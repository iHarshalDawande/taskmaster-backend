import http from 'node:http';
import { loadConfig } from './config.js';
import { notFound } from './errors.js';
import { Router, handleError, parseJsonBody, sendJson } from './http.js';
import { MemoryRepository } from './repositories/memory-store.js';
import { createTaskBreakdownProvider } from './services/ai-generator.js';
import { NotificationHub } from './ws.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerTeamRoutes } from './routes/teams.js';
import { registerTaskRoutes } from './routes/tasks.js';
import { registerCollaborationRoutes } from './routes/comments.js';
import { registerDocsRoutes } from './routes/docs.js';

/**
 * Create a fully wired TaskMaster HTTP + WebSocket server instance.
 * Accepts overrides for dependency injection in tests or Prisma adapters.
 */
export function createApp(overrides = {}) {
  const config = overrides.config || loadConfig();
  const repo = overrides.repo || new MemoryRepository();
  const aiProvider = overrides.aiProvider || createTaskBreakdownProvider(config);
  const hub = new NotificationHub(config.jwtSecret, repo);
  const router = new Router();

  router.get('/api/health', async (ctx) => {
    ctx.send(200, {
      status: 'ok',
      service: 'taskmaster-backend',
      dataStore: config.dataStore,
      aiProvider: aiProvider.name,
      timestamp: new Date().toISOString(),
    });
  });

  const deps = { config, repo, hub, aiProvider };
  registerAuthRoutes(router, deps);
  registerTeamRoutes(router, deps);
  registerTaskRoutes(router, deps);
  registerCollaborationRoutes(router, deps);
  registerDocsRoutes(router, deps);

  const server = http.createServer(async (req, res) => {
    if ((req.method || '').toUpperCase() === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': config.corsOrigin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const match = router.match(req.method || 'GET', url.pathname);
      if (!match) {
        throw notFound(`Route ${req.method} ${url.pathname} not found`);
      }

      const body = await parseJsonBody(req, config.maxBodyBytes);
      const query = Object.fromEntries(url.searchParams.entries());
      const ctx = {
        req,
        res,
        params: match.params,
        query,
        body,
        user: null,
        send: (statusCode, payload) => sendJson(res, statusCode, payload, config.corsOrigin),
      };

      for (const handler of match.handlers) {
        await handler(ctx);
      }
    } catch (err) {
      handleError(res, err, config.corsOrigin);
    }
  });

  hub.attach(server);

  return { server, config, repo, hub, aiProvider };
}
