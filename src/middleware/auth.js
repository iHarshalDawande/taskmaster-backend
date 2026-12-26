import { forbidden, unauthorized } from '../errors.js';
import { verifyJwt } from '../security.js';

/**
 * Create Bearer JWT authentication middleware.
 * Populates `ctx.user` with the authenticated user record.
 */
export function requireAuth(config, repo) {
  return (ctx) => {
    const header = String(ctx.req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) {
      throw unauthorized('Missing or invalid Authorization Bearer header');
    }
    const token = header.slice(7).trim();
    const claims = verifyJwt(token, config.jwtSecret);
    if (claims.type !== 'access' || !claims.sub) {
      throw unauthorized('Invalid access token');
    }
    const user = repo.getUserById(claims.sub);
    if (!user) {
      throw unauthorized('User account no longer exists');
    }
    ctx.user = user;
  };
}

/**
 * Assert the authenticated user belongs to `teamId` and holds one of `allowedRoles`.
 * Throws 403 Forbidden if not a member or role is insufficient.
 */
export function assertTeamRole(repo, teamId, userId, allowedRoles = ['OWNER', 'ADMIN', 'MEMBER']) {
  const membership = repo.getTeamMember(teamId, userId);
  if (!membership) {
    throw forbidden('You are not a member of this team');
  }
  if (!allowedRoles.includes(membership.role)) {
    throw forbidden(`Action requires one of the following roles: ${allowedRoles.join(', ')}`);
  }
  return membership;
}
