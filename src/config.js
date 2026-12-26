import crypto from 'node:crypto';

/**
 * Load runtime configuration from environment variables with safe local defaults.
 * @param {Partial<Record<string, string | undefined>>} env
 */
export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const jwtSecret =
    env.JWT_SECRET || (isProd ? '' : 'taskmaster-dev-access-secret-not-for-prod-32');
  const jwtRefreshSecret =
    env.JWT_REFRESH_SECRET || (isProd ? '' : 'taskmaster-dev-refresh-secret-not-for-prod-32');

  if (isProd && (!jwtSecret || !jwtRefreshSecret)) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be set in production.');
  }

  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: Number(env.PORT || 3000),
    corsOrigin: env.CORS_ORIGIN || '*',
    jwtSecret: jwtSecret || crypto.randomBytes(32).toString('hex'),
    jwtRefreshSecret: jwtRefreshSecret || crypto.randomBytes(32).toString('hex'),
    jwtAccessExpiresIn: Number(env.JWT_ACCESS_EXPIRES_IN || 3600),
    jwtRefreshExpiresIn: Number(env.JWT_REFRESH_EXPIRES_IN || 604800),
    dataStore: env.DATA_STORE || 'memory',
    databaseUrl: env.DATABASE_URL || '',
    aiProvider: (env.AI_PROVIDER || 'offline').toLowerCase(),
    geminiApiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || 'gemini-2.0-flash',
    openaiApiKey: env.OPENAI_API_KEY || '',
    openaiModel: env.OPENAI_MODEL || 'gpt-4o-mini',
    maxBodyBytes: Number(env.MAX_BODY_BYTES || 1_048_576),
  };
}
