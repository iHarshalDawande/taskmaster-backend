import crypto from 'node:crypto';
import { slugify } from '../security.js';

const PRIORITY_RANK = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

/**
 * Zero-dependency in-memory repository implementing the full TaskMaster data contract.
 * Supports multi-team RBAC, task filtering, sorting, full-text search, pagination,
 * comments, and attachment metadata.
 */
export class MemoryRepository {
  constructor() {
    /** @type {Map<string, any>} */
    this.users = new Map();
    /** @type {Map<string, any>} */
    this.teams = new Map();
    /** @type {Map<string, any>} */
    this.members = new Map(); // key: `${teamId}:${userId}`
    /** @type {Map<string, any>} */
    this.tasks = new Map();
    /** @type {Map<string, any>} */
    this.comments = new Map();
    /** @type {Map<string, any>} */
    this.attachments = new Map();
  }

  // ---------------- Users ----------------

  createUser({ email, name, passwordHash, avatarUrl = null, bio = null }) {
    const now = new Date().toISOString();
    const user = {
      id: newId('usr'),
      email: email.toLowerCase().trim(),
      name: name.trim(),
      passwordHash,
      avatarUrl,
      bio,
      refreshTokenHash: null,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return user;
  }

  getUserById(id) {
    return this.users.get(id) || null;
  }

  getUserByEmail(email) {
    const normalized = String(email || '').toLowerCase().trim();
    for (const user of this.users.values()) {
      if (user.email === normalized) return user;
    }
    return null;
  }

  updateUser(id, patch) {
    const user = this.users.get(id);
    if (!user) return null;
    const updated = {
      ...user,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(id, updated);
    return updated;
  }

  // ---------------- Teams ----------------

  createTeam({ name, description = null, ownerId }) {
    const now = new Date().toISOString();
    const team = {
      id: newId('tm'),
      name: name.trim(),
      description,
      slug: slugify(name),
      createdAt: now,
      updatedAt: now,
    };
    this.teams.set(team.id, team);
    this.addOrUpdateTeamMember(team.id, ownerId, 'OWNER');
    return team;
  }

  getTeamById(id) {
    return this.teams.get(id) || null;
  }

  listTeamsForUser(userId) {
    const result = [];
    for (const member of this.members.values()) {
      if (member.userId === userId) {
        const team = this.teams.get(member.teamId);
        if (team) {
          result.push({ ...team, role: member.role });
        }
      }
    }
    return result;
  }

  addOrUpdateTeamMember(teamId, userId, role) {
    const key = `${teamId}:${userId}`;
    const existing = this.members.get(key);
    const record = existing
      ? { ...existing, role }
      : {
          id: newId('mem'),
          teamId,
          userId,
          role,
          joinedAt: new Date().toISOString(),
        };
    this.members.set(key, record);
    return record;
  }

  getTeamMember(teamId, userId) {
    return this.members.get(`${teamId}:${userId}`) || null;
  }

  listTeamMembers(teamId) {
    const result = [];
    for (const member of this.members.values()) {
      if (member.teamId === teamId) {
        const user = this.users.get(member.userId);
        result.push({
          ...member,
          user: user
            ? {
                id: user.id,
                email: user.email,
                name: user.name,
                avatarUrl: user.avatarUrl,
              }
            : null,
        });
      }
    }
    return result;
  }

  removeTeamMember(teamId, userId) {
    return this.members.delete(`${teamId}:${userId}`);
  }

  // ---------------- Tasks ----------------

  createTask({
    teamId,
    title,
    description = null,
    status = 'TODO',
    priority = 'MEDIUM',
    tags = [],
    dueDate = null,
    creatorId,
    assigneeId = null,
  }) {
    const now = new Date().toISOString();
    const task = {
      id: newId('tsk'),
      teamId,
      title: title.trim(),
      description,
      status,
      priority,
      tags: Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean) : [],
      dueDate,
      creatorId,
      assigneeId,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(task.id, task);
    return task;
  }

  getTaskById(id) {
    return this.tasks.get(id) || null;
  }

  /**
   * Filter, search, sort, and paginate tasks across teams visible to the user.
   */
  listTasks({
    allowedTeamIds,
    teamId,
    status,
    priority,
    assigneeId,
    q,
    sortBy = 'createdAt',
    sortOrder = 'desc',
    page = 1,
    limit = 20,
  }) {
    const allowedSet = new Set(allowedTeamIds);
    const search = q ? String(q).toLowerCase().trim() : '';

    let items = [];
    for (const task of this.tasks.values()) {
      if (!allowedSet.has(task.teamId)) continue;
      if (teamId && task.teamId !== teamId) continue;
      if (status && task.status !== status) continue;
      if (priority && task.priority !== priority) continue;
      if (assigneeId && task.assigneeId !== assigneeId) continue;
      if (search) {
        const haystack = [task.title, task.description || '', ...(task.tags || [])]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }
      items.push(task);
    }

    const dir = String(sortOrder).toLowerCase() === 'asc' ? 1 : -1;
    items.sort((a, b) => {
      if (sortBy === 'priority') {
        return ((PRIORITY_RANK[a.priority] || 0) - (PRIORITY_RANK[b.priority] || 0)) * dir;
      }
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title) * dir;
      }
      if (sortBy === 'dueDate') {
        const da = a.dueDate ? Date.parse(a.dueDate) : Number.POSITIVE_INFINITY;
        const db = b.dueDate ? Date.parse(b.dueDate) : Number.POSITIVE_INFINITY;
        return (da - db) * dir;
      }
      const field = sortBy === 'updatedAt' ? 'updatedAt' : 'createdAt';
      return (Date.parse(a[field]) - Date.parse(b[field])) * dir;
    });

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const start = (safePage - 1) * safeLimit;
    const data = items.slice(start, start + safeLimit);

    return {
      data,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages,
      },
    };
  }

  updateTask(id, patch) {
    const task = this.tasks.get(id);
    if (!task) return null;
    const updated = {
      ...task,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(id, updated);
    return updated;
  }

  deleteTask(id) {
    const existed = this.tasks.delete(id);
    if (existed) {
      for (const [cid, c] of this.comments.entries()) {
        if (c.taskId === id) this.comments.delete(cid);
      }
      for (const [aid, a] of this.attachments.entries()) {
        if (a.taskId === id) this.attachments.delete(aid);
      }
    }
    return existed;
  }

  // ---------------- Comments ----------------

  createComment({ taskId, authorId, body }) {
    const now = new Date().toISOString();
    const comment = {
      id: newId('cmt'),
      taskId,
      authorId,
      body: body.trim(),
      createdAt: now,
      updatedAt: now,
    };
    this.comments.set(comment.id, comment);
    return comment;
  }

  getCommentById(id) {
    return this.comments.get(id) || null;
  }

  listComments(taskId) {
    const result = [];
    for (const comment of this.comments.values()) {
      if (comment.taskId === taskId) result.push(comment);
    }
    return result.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  deleteComment(id) {
    return this.comments.delete(id);
  }

  // ---------------- Attachments ----------------

  createAttachment({ taskId, uploaderId, filename, mimeType, sizeBytes, storageUrl }) {
    const attachment = {
      id: newId('att'),
      taskId,
      uploaderId,
      filename: filename.trim(),
      mimeType: mimeType.trim(),
      sizeBytes: Number(sizeBytes),
      storageUrl: storageUrl.trim(),
      createdAt: new Date().toISOString(),
    };
    this.attachments.set(attachment.id, attachment);
    return attachment;
  }

  getAttachmentById(id) {
    return this.attachments.get(id) || null;
  }

  listAttachments(taskId) {
    const result = [];
    for (const att of this.attachments.values()) {
      if (att.taskId === taskId) result.push(att);
    }
    return result.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  deleteAttachment(id) {
    return this.attachments.delete(id);
  }
}
