import crypto from 'node:crypto';
import { badRequest, conflict, unauthorized } from '../errors.js';
import {
  hashPassword,
  hashToken,
  signJwt,
  toPublicUser,
  verifyJwt,
  verifyPassword,
} from '../security.js';
import { requireAuth } from '../middleware/auth.js';

function issueTokenPair(user, config, repo) {
  const accessToken = signJwt(
    { sub: user.id, email: user.email, type: 'access', jti: crypto.randomUUID() },
    config.jwtSecret,
    config.jwtAccessExpiresIn
  );
  const refreshToken = signJwt(
    { sub: user.id, email: user.email, type: 'refresh', jti: crypto.randomUUID() },
    config.jwtRefreshSecret,
    config.jwtRefreshExpiresIn
  );
  repo.updateUser(user.id, { refreshTokenHash: hashToken(refreshToken) });
  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: config.jwtAccessExpiresIn,
  };
}

export function registerAuthRoutes(router, { config, repo }) {
  const authGuard = requireAuth(config, repo);

  router.post('/api/auth/register', async (ctx) => {
    const { email, password, name, bio, avatarUrl } = ctx.body || {};
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw badRequest('A valid email address is required');
    }
    if (!password || typeof password !== 'string' || password.length < 8) {
      throw badRequest('Password must be at least 8 characters long');
    }
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      throw badRequest('Name must be at least 2 characters long');
    }
    if (repo.getUserByEmail(email)) {
      throw conflict('An account with this email already exists');
    }

    const passwordHash = await hashPassword(password);
    const user = repo.createUser({
      email,
      name,
      passwordHash,
      bio: bio ? String(bio).slice(0, 300) : null,
      avatarUrl: avatarUrl ? String(avatarUrl) : null,
    });
    const tokens = issueTokenPair(user, config, repo);

    ctx.send(201, {
      user: toPublicUser(user),
      ...tokens,
    });
  });

  router.post('/api/auth/login', async (ctx) => {
    const { email, password } = ctx.body || {};
    if (!email || !password) {
      throw badRequest('Email and password are required');
    }
    const user = repo.getUserByEmail(email);
    if (!user) {
      throw unauthorized('Invalid email or password');
    }
    const valid = await verifyPassword(String(password), user.passwordHash);
    if (!valid) {
      throw unauthorized('Invalid email or password');
    }
    const tokens = issueTokenPair(user, config, repo);
    ctx.send(200, {
      user: toPublicUser(user),
      ...tokens,
    });
  });

  router.post('/api/auth/refresh', async (ctx) => {
    const { refreshToken } = ctx.body || {};
    if (!refreshToken || typeof refreshToken !== 'string') {
      throw badRequest('refreshToken is required');
    }
    const claims = verifyJwt(refreshToken, config.jwtRefreshSecret);
    if (claims.type !== 'refresh' || !claims.sub) {
      throw unauthorized('Invalid refresh token');
    }
    const user = repo.getUserById(claims.sub);
    if (!user || !user.refreshTokenHash || user.refreshTokenHash !== hashToken(refreshToken)) {
      throw unauthorized('Refresh token has been revoked or rotated');
    }
    const tokens = issueTokenPair(user, config, repo);
    ctx.send(200, {
      user: toPublicUser(user),
      ...tokens,
    });
  });

  router.get('/api/auth/me', authGuard, async (ctx) => {
    const teams = repo.listTeamsForUser(ctx.user.id);
    ctx.send(200, {
      user: toPublicUser(ctx.user),
      teams,
    });
  });

  router.patch('/api/auth/me', authGuard, async (ctx) => {
    const { name, bio, avatarUrl } = ctx.body || {};
    /** @type {Record<string, unknown>} */
    const patch = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2) {
        throw badRequest('Name must be at least 2 characters long');
      }
      patch.name = name.trim();
    }
    if (bio !== undefined) {
      patch.bio = bio === null ? null : String(bio).slice(0, 300);
    }
    if (avatarUrl !== undefined) {
      patch.avatarUrl = avatarUrl === null ? null : String(avatarUrl).trim();
    }
    const updated = repo.updateUser(ctx.user.id, patch);
    ctx.send(200, { user: toPublicUser(updated) });
  });
}
