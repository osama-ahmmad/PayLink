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
});
