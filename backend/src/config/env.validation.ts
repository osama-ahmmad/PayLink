export type NodeEnv = 'development' | 'production' | 'test';

export interface ValidatedEnv {
  NODE_ENV: NodeEnv;
  PORT: number;
  DATABASE_URL: string;
}

const VALID_NODE_ENVS = new Set<NodeEnv>(['development', 'production', 'test']);
const VALID_DB_PROTOCOLS = new Set(['postgresql:', 'postgres:']);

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

  return {
    NODE_ENV: rawNodeEnv as NodeEnv,
    PORT: port,
    DATABASE_URL: databaseUrl,
  };
}
