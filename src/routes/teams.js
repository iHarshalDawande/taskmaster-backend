import { badRequest, notFound } from '../errors.js';
import { assertTeamRole, requireAuth } from '../middleware/auth.js';

const VALID_ROLES = new Set(['OWNER', 'ADMIN', 'MEMBER']);

export function registerTeamRoutes(router, { config, repo, hub }) {
  const authGuard = requireAuth(config, repo);

  router.post('/api/teams', authGuard, async (ctx) => {
    const { name, description } = ctx.body || {};
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      throw badRequest('Team name must be at least 2 characters long');
    }
    const team = repo.createTeam({
      name,
      description: description ? String(description).trim() : null,
      ownerId: ctx.user.id,
    });
    ctx.send(201, {
      team: {
        ...team,
        role: 'OWNER',
      },
    });
  });

  router.get('/api/teams', authGuard, async (ctx) => {
    const teams = repo.listTeamsForUser(ctx.user.id);
    ctx.send(200, { data: teams });
  });

  router.get('/api/teams/:teamId', authGuard, async (ctx) => {
    const { teamId } = ctx.params;
    const team = repo.getTeamById(teamId);
    if (!team) throw notFound('Team not found');
    const membership = assertTeamRole(repo, teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);
    const members = repo.listTeamMembers(teamId);
    ctx.send(200, {
      team: { ...team, role: membership.role },
      members,
    });
  });

  router.post('/api/teams/:teamId/members', authGuard, async (ctx) => {
    const { teamId } = ctx.params;
    const team = repo.getTeamById(teamId);
    if (!team) throw notFound('Team not found');

    // Only OWNER or ADMIN can invite/add members
    const actorMembership = assertTeamRole(repo, teamId, ctx.user.id, ['OWNER', 'ADMIN']);

    const { email, userId, role = 'MEMBER' } = ctx.body || {};
    const normalizedRole = String(role).toUpperCase();
    if (!VALID_ROLES.has(normalizedRole)) {
      throw badRequest('Role must be one of: OWNER, ADMIN, MEMBER');
    }
    if (normalizedRole === 'OWNER' && actorMembership.role !== 'OWNER') {
      assertTeamRole(repo, teamId, ctx.user.id, ['OWNER']);
    }

    const targetUser = userId ? repo.getUserById(String(userId)) : repo.getUserByEmail(String(email || ''));
    if (!targetUser) {
      throw notFound('User not found for invitation');
    }

    const member = repo.addOrUpdateTeamMember(teamId, targetUser.id, normalizedRole);
    hub.broadcastToTeam(teamId, 'team.member_added', {
      teamId,
      userId: targetUser.id,
      role: member.role,
    });

    ctx.send(201, {
      member: {
        ...member,
        user: {
          id: targetUser.id,
          email: targetUser.email,
          name: targetUser.name,
        },
      },
    });
  });

  router.patch('/api/teams/:teamId/members/:userId', authGuard, async (ctx) => {
    const { teamId, userId } = ctx.params;
    const team = repo.getTeamById(teamId);
    if (!team) throw notFound('Team not found');

    // Only OWNER can change member roles
    assertTeamRole(repo, teamId, ctx.user.id, ['OWNER']);

    const existing = repo.getTeamMember(teamId, userId);
    if (!existing) throw notFound('Team member not found');

    const normalizedRole = String(ctx.body?.role || '').toUpperCase();
    if (!VALID_ROLES.has(normalizedRole)) {
      throw badRequest('Role must be one of: OWNER, ADMIN, MEMBER');
    }

    const updated = repo.addOrUpdateTeamMember(teamId, userId, normalizedRole);
    ctx.send(200, { member: updated });
  });

  router.delete('/api/teams/:teamId/members/:userId', authGuard, async (ctx) => {
    const { teamId, userId } = ctx.params;
    const team = repo.getTeamById(teamId);
    if (!team) throw notFound('Team not found');

    if (userId !== ctx.user.id) {
      assertTeamRole(repo, teamId, ctx.user.id, ['OWNER', 'ADMIN']);
    } else {
      assertTeamRole(repo, teamId, ctx.user.id, ['OWNER', 'ADMIN', 'MEMBER']);
    }

    const removed = repo.removeTeamMember(teamId, userId);
    if (!removed) throw notFound('Team member not found');
    ctx.send(200, { removed: true, teamId, userId });
  });
}
