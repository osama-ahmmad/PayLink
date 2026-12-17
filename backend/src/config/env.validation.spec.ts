import { validateEnv } from './env.validation.js';

describe('validateEnv', () => {
  const validDatabaseUrl =
    'postgresql://test_user:test_password@localhost:5433/paylink_test?schema=public';

  it('returns validated defaults when optional variables are omitted', () => {
    const result = validateEnv({ DATABASE_URL: validDatabaseUrl });

    expect(result).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: validDatabaseUrl,
    });
  });

  it('parses valid NODE_ENV and PORT values', () => {
    const result = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: validDatabaseUrl,
    });

    expect(result).toEqual({
      NODE_ENV: 'production',
      PORT: 4000,
      DATABASE_URL: validDatabaseUrl,
    });
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => validateEnv({})).toThrow(
      'Missing required environment variable: DATABASE_URL.',
    );
  });

  it('throws without exposing credentials when DATABASE_URL is invalid', () => {
    const badSecretUrl = 'http://user:super_secret_pw@localhost:5433/paylink';

    try {
      validateEnv({ DATABASE_URL: badSecretUrl });
      expect.unreachable('Expected validateEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain('super_secret_pw');
    }
  });

  it('throws when PORT is invalid', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: validDatabaseUrl, PORT: '99999' }),
    ).toThrow('Invalid PORT');
  });

  it('throws when NODE_ENV is invalid', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: validDatabaseUrl, NODE_ENV: 'staging' }),
    ).toThrow('Invalid NODE_ENV');
  });

  it('validates optional JWT_SECRET and JWT_EXPIRES_IN_SECONDS when provided', () => {
    const secret = 'a'.repeat(32);
    const result = validateEnv({
      DATABASE_URL: validDatabaseUrl,
      JWT_SECRET: secret,
      JWT_EXPIRES_IN_SECONDS: '7200',
    });

    expect(result).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: validDatabaseUrl,
      JWT_SECRET: secret,
      JWT_EXPIRES_IN_SECONDS: 7200,
    });
  });

  it('rejects short JWT_SECRET without leaking the secret value', () => {
    const shortSecret = 'too_short_secret_val';
    try {
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        JWT_SECRET: shortSecret,
      });
      expect.unreachable('Expected validateEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('Invalid JWT_SECRET');
      expect((error as Error).message).not.toContain(shortSecret);
    }
  });

  it('rejects out-of-range JWT_EXPIRES_IN_SECONDS', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        JWT_EXPIRES_IN_SECONDS: '10',
      }),
    ).toThrow('Invalid JWT_EXPIRES_IN_SECONDS');
  });

  it('validates optional biller integration base URLs and callback secrets', () => {
    const result = validateEnv({
      DATABASE_URL: validDatabaseUrl,
      ELECTROCO_BASE_URL: 'http://mock-electroco:4001',
      ELECTROCO_SIGNING_SECRET: 'electroco_v2_hmac_secret_2026',
      AQUACO_BASE_URL: 'http://mock-aquaco:4002/soap',
      TOPUPNET_BASE_URL: 'http://mock-topupnet:4003',
      TOPUPNET_CALLBACK_URL: 'http://app:3000/api/v1/payments/callbacks/TOPUPNET',
      BILLER_CALLBACK_SECRET_TOPUPNET: 'topupnet_callback_secret_2026',
    });

    expect(result.ELECTROCO_BASE_URL).toBe('http://mock-electroco:4001');
    expect(result.ELECTROCO_SIGNING_SECRET).toBe(
      'electroco_v2_hmac_secret_2026',
    );
    expect(result.AQUACO_BASE_URL).toBe('http://mock-aquaco:4002/soap');
    expect(result.TOPUPNET_BASE_URL).toBe('http://mock-topupnet:4003');
    expect(result.TOPUPNET_CALLBACK_URL).toBe(
      'http://app:3000/api/v1/payments/callbacks/TOPUPNET',
    );
    expect(result.BILLER_CALLBACK_SECRET_TOPUPNET).toBe(
      'topupnet_callback_secret_2026',
    );
  });

  it('rejects short ELECTROCO_SIGNING_SECRET without leaking the secret value', () => {
    const shortSecret = 'short_ec_sec';
    try {
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        ELECTROCO_SIGNING_SECRET: shortSecret,
      });
      expect.unreachable('Expected validateEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(
        'Invalid ELECTROCO_SIGNING_SECRET',
      );
      expect((error as Error).message).not.toContain(shortSecret);
    }
  });

  it('rejects malformed or non-http(s) biller base URLs without leaking credentials', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        ELECTROCO_BASE_URL: 'ftp://secret_user:secret_pass@electroco.local',
      }),
    ).toThrow('Invalid ELECTROCO_BASE_URL');

    try {
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        AQUACO_BASE_URL: 'not-a-valid-url',
      });
      expect.unreachable('Expected validateEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('Invalid AQUACO_BASE_URL');
    }
  });

  it('validates optional Redis and reconciliation broker/worker environment variables', () => {
    const result = validateEnv({
      DATABASE_URL: validDatabaseUrl,
      REDIS_URL: 'redis://redis:6379',
      RECONCILIATION_STREAM_KEY: 'paylink:reconciliation:events',
      RECONCILIATION_CONSUMER_GROUP: 'paylink-reconciliation-workers',
      RECONCILIATION_CONSUMER_NAME: 'reconciliation-worker-1',
      RECONCILIATION_MAX_PUBLISH_RETRIES: '5',
      RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS: '1000',
      RECONCILIATION_MAX_CONSUME_RETRIES: '3',
      RECONCILIATION_CLAIM_IDLE_MS: '30000',
      RECONCILIATION_WORKER_POLL_INTERVAL_MS: '1000',
    });

    expect(result.REDIS_URL).toBe('redis://redis:6379');
    expect(result.RECONCILIATION_STREAM_KEY).toBe(
      'paylink:reconciliation:events',
    );
    expect(result.RECONCILIATION_CONSUMER_GROUP).toBe(
      'paylink-reconciliation-workers',
    );
    expect(result.RECONCILIATION_CONSUMER_NAME).toBe(
      'reconciliation-worker-1',
    );
    expect(result.RECONCILIATION_MAX_PUBLISH_RETRIES).toBe(5);
    expect(result.RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS).toBe(1000);
    expect(result.RECONCILIATION_MAX_CONSUME_RETRIES).toBe(3);
    expect(result.RECONCILIATION_CLAIM_IDLE_MS).toBe(30_000);
    expect(result.RECONCILIATION_WORKER_POLL_INTERVAL_MS).toBe(1000);
  });

  it('rejects out-of-range reconciliation worker integer settings', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        RECONCILIATION_MAX_CONSUME_RETRIES: '99',
      }),
    ).toThrow('Invalid RECONCILIATION_MAX_CONSUME_RETRIES');

    expect(() =>
      validateEnv({
        DATABASE_URL: validDatabaseUrl,
        RECONCILIATION_WORKER_POLL_INTERVAL_MS: '10',
      }),
    ).toThrow('Invalid RECONCILIATION_WORKER_POLL_INTERVAL_MS');
  });
});
