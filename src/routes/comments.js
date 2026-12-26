import { badRequest, forbidden, notFound } from '../errors.js';
import { assertTeamRole, requireAuth } from '../middleware/auth.js';

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB metadata cap

export function registerCollaborationRoutes(router, { config, repo, hub }) {
  const authGuard = requireAuth(config, repo);

  // ---------------- Comments ----------------

  router.get('/api/tasks/:taskId/comments', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);
    ctx.send(200, { data: repo.listComments(task.id) });
  });

  router.post('/api/tasks/:taskId/comments', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const { body } = ctx.body || {};
    if (!body || typeof body !== 'string' || body.trim().length < 1) {
      throw badRequest('Comment body is required');
    }

    const comment = repo.createComment({
      taskId: task.id,
      authorId: ctx.user.id,
      body: body.slice(0, 4000),
    });

    hub.broadcastToTeam(task.teamId, 'comment.created', {
      taskId: task.id,
      comment,
    });

    ctx.send(201, { comment });
  });

  router.delete('/api/tasks/:taskId/comments/:commentId', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    const membership = assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const comment = repo.getCommentById(ctx.params.commentId);
    if (!comment || comment.taskId !== task.id) throw notFound('Comment not found');

    if (membership.role === 'MEMBER' && comment.authorId !== ctx.user.id) {
      throw forbidden('Members can only delete their own comments');
    }

    repo.deleteComment(comment.id);
    ctx.send(200, { deleted: true, commentId: comment.id });
  });

  // ---------------- Attachments Metadata ----------------

  router.get('/api/tasks/:taskId/attachments', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);
    ctx.send(200, { data: repo.listAttachments(task.id) });
  });

  router.post('/api/tasks/:taskId/attachments', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const { filename, mimeType, sizeBytes, storageUrl } = ctx.body || {};
    if (!filename || typeof filename !== 'string') {
      throw badRequest('filename is required');
    }
    if (!mimeType || typeof mimeType !== 'string') {
      throw badRequest('mimeType is required');
    }
    const size = Number(sizeBytes);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_ATTACHMENT_BYTES) {
      throw badRequest(`sizeBytes must be between 1 and ${MAX_ATTACHMENT_BYTES}`);
    }
    if (!storageUrl || typeof storageUrl !== 'string' || !/^https?:\/\//i.test(storageUrl)) {
      throw badRequest('storageUrl must be a valid http(s) URL');
    }

    const attachment = repo.createAttachment({
      taskId: task.id,
      uploaderId: ctx.user.id,
      filename,
      mimeType,
      sizeBytes: size,
      storageUrl,
    });

    hub.broadcastToTeam(task.teamId, 'attachment.added', {
      taskId: task.id,
      attachment,
    });

    ctx.send(201, { attachment });
  });

  router.delete('/api/tasks/:taskId/attachments/:attachmentId', authGuard, async (ctx) => {
    const task = repo.getTaskById(ctx.params.taskId);
    if (!task) throw notFound('Task not found');
    const membership = assertTeamRole(repo, task.teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);

    const attachment = repo.getAttachmentById(ctx.params.attachmentId);
    if (!attachment || attachment.taskId !== task.id) throw notFound('Attachment not found');

    if (membership.role === 'MEMBER' && attachment.uploaderId !== ctx.user.id) {
      throw forbidden('Members can only delete attachments they uploaded');
    }

    repo.deleteAttachment(attachment.id);
    ctx.send(200, { deleted: true, attachmentId: attachment.id });
  });
}
