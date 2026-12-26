/**
 * Repository contract implemented by MemoryRepository and ready for a PrismaRepository swap.
 *
 * Methods required by domain services and route handlers:
 * - Users: createUser, getUserById, getUserByEmail, updateUser
 * - Teams: createTeam, getTeamById, listTeamsForUser, addOrUpdateTeamMember, getTeamMember,
 *          listTeamMembers, removeTeamMember
 * - Tasks: createTask, getTaskById, listTasks, updateTask, deleteTask
 * - Comments: createComment, getCommentById, listComments, deleteComment
 * - Attachments: createAttachment, getAttachmentById, listAttachments, deleteAttachment
 *
 * To switch to PostgreSQL + Prisma in production, implement this same interface using
 * `@prisma/client` backed by `prisma/schema.prisma` and inject it into `createApp()`.
 */
export const REPOSITORY_CONTRACT_VERSION = '1.0.0';
