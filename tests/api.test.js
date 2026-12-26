import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { decodeWsFrame } from '../src/ws.js';

/**
 * Minimal RFC 6455 WebSocket test client built on node:net (zero external deps).
 */
function connectWsClient(port, token) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const wsKey = crypto.randomBytes(16).toString('base64');
    const messages = [];
    const waiters = [];
    let rxBuffer = Buffer.alloc(0);
    let upgraded = false;

    const deliver = (msg) => {
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx !== -1) {
        const [waiter] = waiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      } else {
        messages.push(msg);
      }
    };

    const waitForEvent = (predicate, timeoutMs = 3000) => {
      const existingIdx = messages.findIndex(predicate);
      if (existingIdx !== -1) {
        return Promise.resolve(messages.splice(existingIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error(`Timed out waiting for WebSocket event after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push({ predicate, resolve: res, reject: rej, timer });
      });
    };

    socket.on('connect', () => {
      socket.write(
        [
          `GET /ws?token=${encodeURIComponent(token)} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          '\r\n',
        ].join('\r\n')
      );
    });

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      if (!upgraded) {
        const sep = rxBuffer.indexOf('\r\n\r\n');
        if (sep === -1) return;
        const headerText = rxBuffer.subarray(0, sep).toString('utf8');
        if (!headerText.includes('101 Switching Protocols')) {
          socket.destroy();
          return reject(new Error(`WebSocket upgrade failed: ${headerText}`));
        }
        upgraded = true;
        rxBuffer = rxBuffer.subarray(sep + 4);
        resolve({
          waitForEvent,
          close: () => socket.destroy(),
        });
      }

      while (upgraded && rxBuffer.length >= 2) {
        const frame = decodeWsFrame(rxBuffer);
        if (!frame) break;
        rxBuffer = rxBuffer.subarray(frame.bytesConsumed);
        if (frame.opcode === 0x1) {
          try {
            deliver(JSON.parse(frame.payload.toString('utf8')));
          } catch {
            // ignore non-JSON frame
          }
        }
      }
    });

    socket.on('error', reject);
  });
}

async function apiRequest(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';
  return {
    status: res.status,
    data: contentType.includes('application/json') && text ? JSON.parse(text) : text,
  };
}

test('TaskMaster API end-to-end integration suite', async (t) => {
  const { server, hub } = createApp();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    hub.closeAll();
    server.close();
  });

  let ownerToken = '';
  let ownerRefresh = '';
  let ownerId = '';
  let adminToken = '';
  let adminId = '';
  let memberToken = '';
  let memberId = '';
  let outsiderToken = '';
  let teamId = '';
  let taskId = '';
  let memberTaskId = '';
  let commentId = '';
  let attachmentId = '';

  await t.test('health, OpenAPI JSON, and HTML docs endpoints respond properly', async () => {
    const health = await apiRequest(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.aiProvider, 'offline-deterministic');

    const openapi = await apiRequest(baseUrl, '/api/openapi.json');
    assert.equal(openapi.status, 200);
    assert.equal(openapi.data.openapi, '3.1.0');
    assert.ok(openapi.data.paths['/api/tasks/ai-generate']);

    const docs = await apiRequest(baseUrl, '/api/docs');
    assert.equal(docs.status, 200);
    assert.match(docs.data, /TaskMaster API/);
  });

  await t.test('auth: register, duplicate 409, bad login 401, login, refresh rotation, profile update', async () => {
    const missingAuth = await apiRequest(baseUrl, '/api/auth/me');
    assert.equal(missingAuth.status, 401);

    const ownerReg = await apiRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Harshal Owner', email: 'owner@example.com', password: 'Password123!' },
    });
    assert.equal(ownerReg.status, 201);
    assert.ok(ownerReg.data.accessToken);
    assert.ok(ownerReg.data.refreshToken);
    assert.equal(ownerReg.data.user.passwordHash, undefined);
    ownerToken = ownerReg.data.accessToken;
    ownerRefresh = ownerReg.data.refreshToken;
    ownerId = ownerReg.data.user.id;

    const dup = await apiRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Dup Owner', email: 'owner@example.com', password: 'Password123!' },
    });
    assert.equal(dup.status, 409);

    const badLogin = await apiRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@example.com', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    const login = await apiRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@example.com', password: 'Password123!' },
    });
    assert.equal(login.status, 200);
    ownerToken = login.data.accessToken;
    ownerRefresh = login.data.refreshToken;

    const refreshed = await apiRequest(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: ownerRefresh },
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.accessToken);

    // Old refresh token must be rejected after rotation
    const staleRefresh = await apiRequest(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: ownerRefresh },
    });
    assert.equal(staleRefresh.status, 401);
    ownerToken = refreshed.data.accessToken;

    const profilePatch = await apiRequest(baseUrl, '/api/auth/me', {
      method: 'PATCH',
      token: ownerToken,
      body: { bio: 'Building resilient backend APIs.' },
    });
    assert.equal(profilePatch.status, 200);
    assert.equal(profilePatch.data.user.bio, 'Building resilient backend APIs.');

    const adminReg = await apiRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Alex Admin', email: 'admin@example.com', password: 'Password123!' },
    });
    adminToken = adminReg.data.accessToken;
    adminId = adminReg.data.user.id;

    const memberReg = await apiRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Maya Member', email: 'member@example.com', password: 'Password123!' },
    });
    memberToken = memberReg.data.accessToken;
    memberId = memberReg.data.user.id;

    const outsiderReg = await apiRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Sam Outsider', email: 'outsider@example.com', password: 'Password123!' },
    });
    outsiderToken = outsiderReg.data.accessToken;
  });

  await t.test('teams & RBAC: owner/admin/member permissions and 403 enforcement', async () => {
    const teamRes = await apiRequest(baseUrl, '/api/teams', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Core Platform', description: 'API and infrastructure squad' },
    });
    assert.equal(teamRes.status, 201);
    assert.equal(teamRes.data.team.role, 'OWNER');
    teamId = teamRes.data.team.id;

    const addAdmin = await apiRequest(baseUrl, `/api/teams/${teamId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: { email: 'admin@example.com', role: 'ADMIN' },
    });
    assert.equal(addAdmin.status, 201);
    assert.equal(addAdmin.data.member.role, 'ADMIN');

    // ADMIN can add MEMBER
    const addMember = await apiRequest(baseUrl, `/api/teams/${teamId}/members`, {
      method: 'POST',
      token: adminToken,
      body: { email: 'member@example.com', role: 'MEMBER' },
    });
    assert.equal(addMember.status, 201);
    assert.equal(addMember.data.member.role, 'MEMBER');

    // MEMBER cannot add other users -> 403
    const memberInviteForbidden = await apiRequest(baseUrl, `/api/teams/${teamId}/members`, {
      method: 'POST',
      token: memberToken,
      body: { email: 'outsider@example.com', role: 'MEMBER' },
    });
    assert.equal(memberInviteForbidden.status, 403);

    // ADMIN cannot change roles (OWNER-only) -> 403
    const adminRoleChangeForbidden = await apiRequest(
      baseUrl,
      `/api/teams/${teamId}/members/${memberId}`,
      {
        method: 'PATCH',
        token: adminToken,
        body: { role: 'ADMIN' },
      }
    );
    assert.equal(adminRoleChangeForbidden.status, 403);

    // Outsider cannot view team -> 403
    const outsiderGetForbidden = await apiRequest(baseUrl, `/api/teams/${teamId}`, {
      token: outsiderToken,
    });
    assert.equal(outsiderGetForbidden.status, 403);
  });

  await t.test('tasks CRUD, filter, search, sort, pagination, and WebSocket live broadcasts', async () => {
    const wsClient = await connectWsClient(port, memberToken);
    const readyEvent = await wsClient.waitForEvent((m) => m.event === 'connection.ready');
    assert.equal(readyEvent.data.userId, memberId);

    const created1 = await apiRequest(baseUrl, '/api/tasks', {
      method: 'POST',
      token: ownerToken,
      body: {
        teamId,
        title: 'Build JWT refresh rotation',
        description: 'Secure token rotation with SHA-256 digest storage',
        status: 'IN_PROGRESS',
        priority: 'URGENT',
        tags: ['security', 'auth'],
        assigneeId: memberId,
      },
    });
    assert.equal(created1.status, 201);
    taskId = created1.data.task.id;

    const wsCreated = await wsClient.waitForEvent(
      (m) => m.event === 'task.created' && m.data.task.id === taskId
    );
    assert.equal(wsCreated.data.task.title, 'Build JWT refresh rotation');

    const wsAssigned = await wsClient.waitForEvent(
      (m) => m.event === 'task.assigned' && m.data.taskId === taskId
    );
    assert.equal(wsAssigned.data.assigneeId, memberId);

    const created2 = await apiRequest(baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: {
        teamId,
        title: 'Add Postgres indexes',
        description: 'Index team_id, status, and due_date columns',
        status: 'TODO',
        priority: 'HIGH',
        tags: ['database'],
        assigneeId: adminId,
      },
    });
    assert.equal(created2.status, 201);

    const createdByMember = await apiRequest(baseUrl, '/api/tasks', {
      method: 'POST',
      token: memberToken,
      body: {
        teamId,
        title: 'Update README diagram',
        description: 'Add Mermaid ER diagram to docs',
        status: 'TODO',
        priority: 'LOW',
        tags: ['docs'],
      },
    });
    assert.equal(createdByMember.status, 201);
    memberTaskId = createdByMember.data.task.id;

    // Filter by status & priority
    const filtered = await apiRequest(
      baseUrl,
      `/api/tasks?teamId=${teamId}&status=TODO&priority=HIGH`,
      { token: ownerToken }
    );
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.data.length, 1);
    assert.equal(filtered.data.data[0].title, 'Add Postgres indexes');

    // Search
    const searched = await apiRequest(baseUrl, '/api/tasks?q=mermaid', { token: memberToken });
    assert.equal(searched.status, 200);
    assert.equal(searched.data.data.length, 1);
    assert.equal(searched.data.data[0].id, memberTaskId);

    // Sort by priority desc + pagination
    const sorted = await apiRequest(
      baseUrl,
      `/api/tasks?teamId=${teamId}&sortBy=priority&sortOrder=desc&page=1&limit=2`,
      { token: ownerToken }
    );
    assert.equal(sorted.status, 200);
    assert.equal(sorted.data.data.length, 2);
    assert.equal(sorted.data.data[0].priority, 'URGENT');
    assert.equal(sorted.data.meta.total, 3);
    assert.equal(sorted.data.meta.totalPages, 2);

    // Update task -> broadcasts task.updated
    const updated = await apiRequest(baseUrl, `/api/tasks/${taskId}`, {
      method: 'PATCH',
      token: memberToken,
      body: { status: 'IN_REVIEW' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.task.status, 'IN_REVIEW');

    const wsUpdated = await wsClient.waitForEvent(
      (m) => m.event === 'task.updated' && m.data.task.id === taskId
    );
    assert.equal(wsUpdated.data.task.status, 'IN_REVIEW');

    // Comments & Attachments metadata + WS broadcast
    const commentRes = await apiRequest(baseUrl, `/api/tasks/${taskId}/comments`, {
      method: 'POST',
      token: ownerToken,
      body: { body: 'Token rotation verified with integration tests.' },
    });
    assert.equal(commentRes.status, 201);
    commentId = commentRes.data.comment.id;

    const wsComment = await wsClient.waitForEvent(
      (m) => m.event === 'comment.created' && m.data.comment.id === commentId
    );
    assert.equal(wsComment.data.taskId, taskId);

    const attachmentRes = await apiRequest(baseUrl, `/api/tasks/${taskId}/attachments`, {
      method: 'POST',
      token: ownerToken,
      body: {
        filename: 'security-checklist.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 128000,
        storageUrl: 'https://storage.example.com/files/security-checklist.pdf',
      },
    });
    assert.equal(attachmentRes.status, 201);
    attachmentId = attachmentRes.data.attachment.id;

    const detail = await apiRequest(baseUrl, `/api/tasks/${taskId}`, { token: memberToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.comments.length, 1);
    assert.equal(detail.data.attachments.length, 1);

    // RBAC: MEMBER cannot delete OWNER's task -> 403
    const deleteForbidden = await apiRequest(baseUrl, `/api/tasks/${taskId}`, {
      method: 'DELETE',
      token: memberToken,
    });
    assert.equal(deleteForbidden.status, 403);

    // MEMBER cannot delete OWNER's comment/attachment -> 403
    const delCmtForbidden = await apiRequest(baseUrl, `/api/tasks/${taskId}/comments/${commentId}`, {
      method: 'DELETE',
      token: memberToken,
    });
    assert.equal(delCmtForbidden.status, 403);

    const delAttForbidden = await apiRequest(
      baseUrl,
      `/api/tasks/${taskId}/attachments/${attachmentId}`,
      { method: 'DELETE', token: memberToken }
    );
    assert.equal(delAttForbidden.status, 403);

    // MEMBER can delete their own task
    const delOwn = await apiRequest(baseUrl, `/api/tasks/${memberTaskId}`, {
      method: 'DELETE',
      token: memberToken,
    });
    assert.equal(delOwn.status, 200);

    // Outsider cannot read task -> 403
    const outsiderRead = await apiRequest(baseUrl, `/api/tasks/${taskId}`, { token: outsiderToken });
    assert.equal(outsiderRead.status, 403);

    wsClient.close();
  });

  await t.test('AI task generator returns structured breakdown and optionally persists subtasks', async () => {
    const generated = await apiRequest(baseUrl, '/api/tasks/ai-generate', {
      method: 'POST',
      token: ownerToken,
      body: {
        goal: 'Build webhook delivery retry queue with dead-letter support',
        context: 'PostgreSQL backend with idempotency keys',
        maxTasks: 4,
        teamId,
        persist: true,
      },
    });
    assert.equal(generated.status, 200);
    assert.equal(generated.data.provider, 'offline-deterministic');
    assert.equal(generated.data.subtasks.length, 4);
    assert.equal(generated.data.createdTasks.length, 4);
    assert.ok(generated.data.totalEstimatedHours > 0);
  });
});
