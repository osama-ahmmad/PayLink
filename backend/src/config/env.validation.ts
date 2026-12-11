export type NodeEnv = 'development' | 'production' | 'test';

export interface ValidatedEnv {
  NODE_ENV: NodeEnv;
  PORT: number;
  DATABASE_URL: string;
  JWT_SECRET?: string;
  JWT_EXPIRES_IN_SECONDS?: number;
  BILLER_CALLBACK_SECRET?: string;
}

const VALID_NODE_ENVS = new Set<NodeEnv>(['development', 'production', 'test']);
const VALID_DB_PROTOCOLS = new Set(['postgresql:', 'postgres:']);
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_JWT_EXPIRES_IN_SECONDS = 60;
const MAX_JWT_EXPIRES_IN_SECONDS = 86_400;

export function validateEnv(config: Record<string, unknown>): ValidatedEnv {
  const rawNodeEnv =
    typeof config.NODE_ENV === 'string' && config.NODE_ENV.trim().length > 0
      ? config.NODE_ENV.trim()
      : 'development';

  if (!VALID_NODE_ENVS.has(rawNodeEnv as NodeEnv)) {
    throw new Error(
      'Invalid NODE_ENV: expected one of development, production, test.',
    );
  }

  const rawPort = config.PORT;
  let port = 3000;
  if (rawPort !== undefined && rawPort !== '') {
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new Error('Invalid PORT: expected an integer between 1 and 65535.');
    }
    port = parsed;
  }

  const rawDatabaseUrl = config.DATABASE_URL;
  if (
    typeof rawDatabaseUrl !== 'string' ||
    rawDatabaseUrl.trim().length === 0
  ) {
    throw new Error('Missing required environment variable: DATABASE_URL.');
  }

  const databaseUrl = rawDatabaseUrl.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error(
      'Invalid DATABASE_URL: must be a valid PostgreSQL connection URL.',
    );
  }

  if (!VALID_DB_PROTOCOLS.has(parsedUrl.protocol) || !parsedUrl.hostname) {
    throw new Error(
      'Invalid DATABASE_URL: must use postgresql:// or postgres:// with a valid host.',
    );
  }

  const validated: ValidatedEnv = {
    NODE_ENV: rawNodeEnv as NodeEnv,
    PORT: port,
    DATABASE_URL: databaseUrl,
  };

  const rawJwtSecret = config.JWT_SECRET;
  if (rawJwtSecret !== undefined && rawJwtSecret !== '') {
    if (
      typeof rawJwtSecret !== 'string' ||
      rawJwtSecret.trim().length < MIN_JWT_SECRET_LENGTH
    ) {
      throw new Error(
        `Invalid JWT_SECRET: must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`,
      );
    }
    validated.JWT_SECRET = rawJwtSecret.trim();
  }

  const rawJwtExpires = config.JWT_EXPIRES_IN_SECONDS;
  if (rawJwtExpires !== undefined && rawJwtExpires !== '') {
    const parsedExpires = Number(rawJwtExpires);
    if (
      !Number.isInteger(parsedExpires) ||
      parsedExpires < MIN_JWT_EXPIRES_IN_SECONDS ||
      parsedExpires > MAX_JWT_EXPIRES_IN_SECONDS
    ) {
      throw new Error(
        `Invalid JWT_EXPIRES_IN_SECONDS: expected an integer between ${MIN_JWT_EXPIRES_IN_SECONDS} and ${MAX_JWT_EXPIRES_IN_SECONDS}.`,
      );
    }
    validated.JWT_EXPIRES_IN_SECONDS = parsedExpires;
  }

  const rawCallbackSecret = config.BILLER_CALLBACK_SECRET;
  if (rawCallbackSecret !== undefined && rawCallbackSecret !== '') {
    if (
      typeof rawCallbackSecret !== 'string' ||
      rawCallbackSecret.trim().length < 16
    ) {
      throw new Error(
        'Invalid BILLER_CALLBACK_SECRET: must be at least 16 characters long.',
      );
    }
    validated.BILLER_CALLBACK_SECRET = rawCallbackSecret.trim();
  }

  return validated;
}
