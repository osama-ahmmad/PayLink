export type NodeEnv = 'development' | 'production' | 'test';

export interface ValidatedEnv {
  NODE_ENV: NodeEnv;
  PORT: number;
  DATABASE_URL: string;
  JWT_SECRET?: string;
  JWT_EXPIRES_IN_SECONDS?: number;
  BILLER_CALLBACK_SECRET?: string;
  BILLER_CALLBACK_SECRET_TOPUPNET?: string;
  ELECTROCO_BASE_URL?: string;
  ELECTROCO_API_KEY?: string;
  ELECTROCO_SIGNING_SECRET?: string;
  AQUACO_BASE_URL?: string;
  AQUACO_API_KEY?: string;
  TOPUPNET_BASE_URL?: string;
  TOPUPNET_API_KEY?: string;
  TOPUPNET_CALLBACK_URL?: string;
  NETCO_BASE_URL?: string;
  NETCO_API_KEY?: string;
  REDIS_URL?: string;
  NOTIFICATION_STREAM_KEY?: string;
  NOTIFICATION_CONSUMER_GROUP?: string;
  NOTIFICATION_MAX_RETRIES?: number;
  NOTIFICATION_RETRY_BASE_DELAY_MS?: number;
  NOTIFICATION_WORKER_POLL_INTERVAL_MS?: number;
  RECONCILIATION_STREAM_KEY?: string;
  RECONCILIATION_CONSUMER_GROUP?: string;
  RECONCILIATION_CONSUMER_NAME?: string;
  RECONCILIATION_MAX_PUBLISH_RETRIES?: number;
  RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS?: number;
  RECONCILIATION_MAX_CONSUME_RETRIES?: number;
  RECONCILIATION_CLAIM_IDLE_MS?: number;
  RECONCILIATION_WORKER_POLL_INTERVAL_MS?: number;
  SMS_PROVIDER_URL?: string;
  SMS_PROVIDER_API_KEY?: string;
  PUSH_PROVIDER_URL?: string;
  PUSH_PROVIDER_API_KEY?: string;
  EMAIL_PROVIDER_URL?: string;
  EMAIL_PROVIDER_API_KEY?: string;
}

const VALID_NODE_ENVS = new Set<NodeEnv>(['development', 'production', 'test']);
const VALID_DB_PROTOCOLS = new Set(['postgresql:', 'postgres:']);
const VALID_HTTP_PROTOCOLS = new Set(['http:', 'https:']);
const VALID_REDIS_PROTOCOLS = new Set(['redis:', 'rediss:']);
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_JWT_EXPIRES_IN_SECONDS = 60;
const MAX_JWT_EXPIRES_IN_SECONDS = 86_400;

function validateOptionalHttpUrl(
  config: Record<string, unknown>,
  key: string,
): string | undefined {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`Invalid ${key}: must be a valid http:// or https:// URL.`);
  }
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${key}: must be a valid http:// or https:// URL.`);
  }
  if (!VALID_HTTP_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) {
    throw new Error(`Invalid ${key}: must use http:// or https:// with a valid host.`);
  }
  return trimmed.replace(/\/+$/, '');
}

function validateOptionalSecret(
  config: Record<string, unknown>,
  key: string,
  minLength: number,
): string | undefined {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string' || raw.trim().length < minLength) {
    throw new Error(
      `Invalid ${key}: must be at least ${minLength} characters long.`,
    );
  }
  return raw.trim();
}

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

  const callbackSecret = validateOptionalSecret(
    config,
    'BILLER_CALLBACK_SECRET',
    16,
  );
  if (callbackSecret !== undefined) {
    validated.BILLER_CALLBACK_SECRET = callbackSecret;
  }

  const topupCallbackSecret = validateOptionalSecret(
    config,
    'BILLER_CALLBACK_SECRET_TOPUPNET',
    16,
  );
  if (topupCallbackSecret !== undefined) {
    validated.BILLER_CALLBACK_SECRET_TOPUPNET = topupCallbackSecret;
  }

  const electroCoSigningSecret = validateOptionalSecret(
    config,
    'ELECTROCO_SIGNING_SECRET',
    16,
  );
  if (electroCoSigningSecret !== undefined) {
    validated.ELECTROCO_SIGNING_SECRET = electroCoSigningSecret;
  }

  const optionalUrlKeys = [
    'ELECTROCO_BASE_URL',
    'AQUACO_BASE_URL',
    'TOPUPNET_BASE_URL',
    'TOPUPNET_CALLBACK_URL',
    'NETCO_BASE_URL',
    'SMS_PROVIDER_URL',
    'PUSH_PROVIDER_URL',
    'EMAIL_PROVIDER_URL',
  ] as const;
  for (const key of optionalUrlKeys) {
    const validatedUrl = validateOptionalHttpUrl(config, key);
    if (validatedUrl !== undefined) {
      validated[key] = validatedUrl;
    }
  }

  const optionalApiKeyKeys = [
    'ELECTROCO_API_KEY',
    'AQUACO_API_KEY',
    'TOPUPNET_API_KEY',
    'NETCO_API_KEY',
    'SMS_PROVIDER_API_KEY',
    'PUSH_PROVIDER_API_KEY',
    'EMAIL_PROVIDER_API_KEY',
    'NOTIFICATION_STREAM_KEY',
    'NOTIFICATION_CONSUMER_GROUP',
    'RECONCILIATION_STREAM_KEY',
    'RECONCILIATION_CONSUMER_GROUP',
    'RECONCILIATION_CONSUMER_NAME',
  ] as const;
  for (const key of optionalApiKeyKeys) {
    const rawKey = config[key];
    if (typeof rawKey === 'string' && rawKey.trim().length > 0) {
      validated[key] = rawKey.trim();
    }
  }

  const rawRedisUrl = config.REDIS_URL;
  if (rawRedisUrl !== undefined && rawRedisUrl !== '') {
    if (typeof rawRedisUrl !== 'string' || rawRedisUrl.trim().length === 0) {
      throw new Error(
        'Invalid REDIS_URL: must be a valid redis:// or rediss:// URL.',
      );
    }
    const trimmedRedisUrl = rawRedisUrl.trim();
    let parsedRedis: URL;
    try {
      parsedRedis = new URL(trimmedRedisUrl);
    } catch {
      throw new Error(
        'Invalid REDIS_URL: must be a valid redis:// or rediss:// URL.',
      );
    }
    if (!VALID_REDIS_PROTOCOLS.has(parsedRedis.protocol) || !parsedRedis.hostname) {
      throw new Error(
        'Invalid REDIS_URL: must use redis:// or rediss:// with a valid host.',
      );
    }
    validated.REDIS_URL = trimmedRedisUrl;
  }

  const optionalIntBounds: Array<{
    key:
      | 'NOTIFICATION_MAX_RETRIES'
      | 'NOTIFICATION_RETRY_BASE_DELAY_MS'
      | 'NOTIFICATION_WORKER_POLL_INTERVAL_MS'
      | 'RECONCILIATION_MAX_PUBLISH_RETRIES'
      | 'RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS'
      | 'RECONCILIATION_MAX_CONSUME_RETRIES'
      | 'RECONCILIATION_CLAIM_IDLE_MS'
      | 'RECONCILIATION_WORKER_POLL_INTERVAL_MS';
    min: number;
    max: number;
  }> = [
    { key: 'NOTIFICATION_MAX_RETRIES', min: 0, max: 10 },
    { key: 'NOTIFICATION_RETRY_BASE_DELAY_MS', min: 10, max: 300_000 },
    { key: 'NOTIFICATION_WORKER_POLL_INTERVAL_MS', min: 50, max: 60_000 },
    { key: 'RECONCILIATION_MAX_PUBLISH_RETRIES', min: 0, max: 10 },
    { key: 'RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS', min: 10, max: 300_000 },
    { key: 'RECONCILIATION_MAX_CONSUME_RETRIES', min: 0, max: 10 },
    { key: 'RECONCILIATION_CLAIM_IDLE_MS', min: 0, max: 3_600_000 },
    { key: 'RECONCILIATION_WORKER_POLL_INTERVAL_MS', min: 50, max: 60_000 },
  ];
  for (const { key, min, max } of optionalIntBounds) {
    const rawVal = config[key];
    if (rawVal !== undefined && rawVal !== '') {
      const parsed = Number(rawVal);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new Error(
          `Invalid ${key}: expected an integer between ${min} and ${max}.`,
        );
      }
      validated[key] = parsed;
    }
  }

  return validated;
}
