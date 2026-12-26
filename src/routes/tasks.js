import { badRequest, forbidden, notFound } from '../errors.js';
import { assertTeamRole, requireAuth } from '../middleware/auth.js';

const VALID_STATUSES = new Set(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']);
const VALID_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

export function registerTaskRoutes(router, { config, repo, hub, aiProvider }) {
  const authGuard = requireAuth(config, repo);

  // Must be registered before `/api/tasks/:taskId`
  router.post('/api/tasks/ai-generate', authGuard, async (ctx) => {
    const { goal, context = '', maxTasks = 5, teamId, persist = false } = ctx.body || {};
    if (!goal || typeof goal !== 'string' || goal.trim().length < 5) {
      throw badRequest('goal must be a descriptive string of at least 5 characters');
    }

    if (persist || teamId) {
      if (!teamId) throw badRequest('teamId is required when persist=true');
      const team = repo.getTeamById(String(teamId));
      if (!team) throw notFound('Team not found');
      assertTeamRole(repo, team.id, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);
    }

    const breakdown = await aiProvider.generate(goal.trim(), String(context || ''), Number(maxTasks) || 5);
    const createdTasks = [];

    if (persist && teamId) {
      for (const subtask of breakdown.subtasks) {
        const task = repo.createTask({
          teamId: String(teamId),
          title: subtask.title,
          description: subtask.description,
          status: 'TODO',
          priority: subtask.priority,
          tags: subtask.tags,
          creatorId: ctx.user.id,
        });
        createdTasks.push(task);
        hub.broadcastToTeam(task.teamId, 'task.created', { task, source: 'ai-generate' });
      }
    }

    ctx.send(200, {
      ...breakdown,
      ...(persist ? { createdTasks } : {}),
    });
  });

  router.post('/api/tasks', authGuard, async (ctx) => {
    const {
      teamId,
      title,
      description = null,
      status = 'TODO',
      priority = 'MEDIUM',
      tags = [],
      dueDate = null,
      assigneeId = null,
    } = ctx.body || {};

    if (!teamId || typeof teamId !== 'string') {
      throw badRequest('teamId is required');
    }
    const team = repo.getTeamById(teamId);
    if (!team) throw notFound('Team not found');
    assertTeamRole(repo, teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    if (!title || typeof title !== 'string' || title.trim().length < 2) {
      throw badRequest('Task title must be at least 2 characters long');
    }

    const normalizedStatus = String(status).toUpperCase();
    const normalizedPriority = String(priority).toUpperCase();
    if (!VALID_STATUSES.has(normalizedStatus)) {
      throw badRequest('Invalid status. Allowed: TODO, IN_PROGRESS, IN_REVIEW, DONE');
    }
    if (!VALID_PRIORITIES.has(normalizedPriority)) {
      throw badRequest('Invalid priority. Allowed: LOW, MEDIUM, HIGH, URGENT');
    }

    if (assigneeId) {
      const assigneeMember = repo.getTeamMember(teamId, String(assigneeId));
      if (!assigneeMember) {
        throw badRequest('assigneeId must belong to the target team');
      }
    }

    const task = repo.createTask({
      teamId,
      title,
      description: description === null ? null : String(description),
      status: normalizedStatus,
      priority: normalizedPriority,
      tags: Array.isArray(tags) ? tags : [],
      dueDate: dueDate ? String(dueDate) : null,
      creatorId: ctx.user.id,
      assigneeId: assigneeId ? String(assigneeId) : null,
    });

    hub.broadcastToTeam(teamId, 'task.created', { task });
    if (task.assigneeId) {
      hub.broadcastToTeam(teamId, 'task.assigned', {
        taskId: task.id,
        assigneeId: task.assigneeId,
        assignedBy: ctx.user.id,
      });
    }

    ctx.send(201, { task });
  });

  router.get('/api/tasks', authGuard, async (ctx) => {
    const allowedTeamIds = repo.listTeamsForUser(ctx.user.id).map((t) => t.id);
    const { teamId, status, priority, assigneeId, q, sortBy, sortOrder, page, limit } = ctx.query;

    if (teamId && !allowedTeamIds.includes(teamId)) {
      throw forbidden('You are not a member of the requested team');
    }

    const normalizedStatus = status ? String(status).toUpperCase() : undefined;
    const normalizedPriority = priority ? String(priority).toUpperCase() : undefined;

    if (normalizedStatus && !VALID_STATUSES.has(normalizedStatus)) {
      throw badRequest('Invalid status filter');
    }
    if (normalizedPriority && !VALID_PRIORITIES.has(normalizedPriority)) {
      throw badRequest('Invalid priority filter');
    }

    const result = repo.listTasks({
      allowedTeamIds,
      teamId: teamId || undefined,
      status: normalizedStatus,
      priority: normalizedPriority,
      assigneeId: assigneeId || undefined,
      q: q || undefined,
      sortBy: sortBy || 'createdAt',
      sortOrder: sortOrder || 'desc',
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });

    ctx.send(200, result);
  });

  router.get('/api/tasks/:taskId', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const comments = repo.listComments(task.id);
    const attachments = repo.listAttachments(task.id);
    ctx.send(200, { task, comments, attachments });
  });

  router.patch('/api/tasks/:taskId', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const { title, description, status, priority, tags, dueDate, assigneeId } = ctx.body || {};
    /** @type {Record<string, unknown>} */
    const patch = {};

    if (title !== undefined) {
      if (typeof title !== 'string' || title.trim().length < 2) {
        throw badRequest('Task title must be at least 2 characters long');
      }
      patch.title = title.trim();
    }
    if (description !== undefined) {
      patch.description = description === null ? null : String(description);
    }
    if (status !== undefined) {
      const normalizedStatus = String(status).toUpperCase();
      if (!VALID_STATUSES.has(normalizedStatus)) {
        throw badRequest('Invalid status. Allowed: TODO, IN_PROGRESS, IN_REVIEW, DONE');
      }
      patch.status = normalizedStatus;
    }
    if (priority !== undefined) {
      const normalizedPriority = String(priority).toUpperCase();
      if (!VALID_PRIORITIES.has(normalizedPriority)) {
        throw badRequest('Invalid priority. Allowed: LOW, MEDIUM, HIGH, URGENT');
      }
      patch.priority = normalizedPriority;
    }
    if (tags !== undefined) {
      patch.tags = Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean) : [];
    }
    if (dueDate !== undefined) {
      patch.dueDate = dueDate === null ? null : String(dueDate);
    }
    if (assigneeId !== undefined) {
      if (assigneeId === null) {
        patch.assigneeId = null;
      } else {
        const assigneeMember = repo.getTeamMember(task.teamId, String(assigneeId));
        if (!assigneeMember) {
          throw badRequest('assigneeId must belong to the task team');
        }
        patch.assigneeId = String(assigneeId);
      }
    }

    const updated = repo.updateTask(task.id, patch);
    hub.broadcastToTeam(task.teamId, 'task.updated', {
      task: updated,
      updatedBy: ctx.user.id,
    });
    if (patch.assigneeId !== undefined && patch.assigneeId !== task.assigneeId) {
      hub.broadcastToTeam(task.teamId, 'task.assigned', {
        taskId: updated.id,
        assigneeId: updated.assigneeId,
        assignedBy: ctx.user.id,
      });
    }

    ctx.send(200, { task: updated });
  });

  router.delete('/api/tasks/:taskId', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    const membership = assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    // RBAC: MEMBER can only delete tasks they created; OWNER/ADMIN can delete any team task
    if (membership.role === 'MEMBER' && task.creatorId !== ctx.user.id) {
      throw forbidden('Members can only delete tasks they created');
    }

    repo.deleteTask(task.id);
    hub.broadcastToTeam(task.teamId, 'task.deleted', {
      taskId: task.id,
      deletedBy: ctx.user.id,
    });
    ctx.send(200, { deleted: true, taskId: task.id });
  });
}
