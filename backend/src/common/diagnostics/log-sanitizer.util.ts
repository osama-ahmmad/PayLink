import { HttpStatus } from '@nestjs/common';

const SENSITIVE_KEY_PATTERN =
  /(pass(word|phrase)?|secret|token|authorization|cookie|jwt|signature|cvv|cardpan|card_pan|pan|otp|salt|apikey|api_key|private[_-]?key|connection[_-]?string|database[_-]?url|redis[_-]?url)/i;

const SECRET_VALUE_PATTERNS: readonly { pattern: RegExp; replacement: string }[] =
  [
    {
      pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
      replacement: 'Bearer [REDACTED]',
    },
    {
      pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/g,
      replacement: '[REDACTED_JWT]',
    },
    {
      pattern: /\b(postgres(?:ql)?|redis(?:s)?):\/\/[^\s'"`]+/gi,
      replacement: '$1://[REDACTED_DSN]',
    },
    {
      pattern: /\bsha256=[a-f0-9]{32,128}\b/gi,
      replacement: 'sha256=[REDACTED_HMAC]',
    },
    {
      pattern:
        /\b(password(?:_hash)?|secret|jwt|token|api_?key)\s*[:=]\s*(['"]?)[^\s,'";)]+\2/gi,
      replacement: '$1=[REDACTED]',
    },
    {
      pattern: /\b(?:\d[ -]*?){13,19}\b/g,
      replacement: '[REDACTED_PAN]',
    },
  ];

export type PayLinkServiceDomain =
  | 'infrastructure'
  | 'identity-auth'
  | 'identity-users'
  | 'identity-kyc'
  | 'identity-limits'
  | 'biller-catalog'
  | 'biller-inquiries'
  | 'wallet-financial'
  | 'ledger'
  | 'fees'
  | 'promotions'
  | 'payments'
  | 'refunds'
  | 'disputes'
  | 'reconciliation'
  | 'audit'
  | 'unknown';

export type DiagnosticErrorCategory =
  | 'AUTHENTICATION'
  | 'AUTHORIZATION'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'IDEMPOTENCY_CONFLICT'
  | 'STATE_CONFLICT'
  | 'BUSINESS_RULE'
  | 'EXTERNAL_BILLER'
  | 'DATABASE'
  | 'INFRASTRUCTURE'
  | 'UNHANDLED_INTERNAL';

export function sanitizeDiagnosticString(input: string): string {
  let sanitized = input;
  for (const rule of SECRET_VALUE_PATTERNS) {
    sanitized = sanitized.replace(rule.pattern, rule.replacement);
  }
  return sanitized;
}

/**
 * Recursively redacts sensitive keys and secret-shaped strings so diagnostic
 * logs and failure reports never leak credentials, JWTs, passwords, card PANs,
 * OTPs, or HMAC signing secrets.
 */
export function sanitizeDiagnosticValue(
  value: unknown,
  depth = 0,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (depth > 5) {
    return '[TRUNCATED]';
  }
  if (typeof value === 'string') {
    return sanitizeDiagnosticString(value);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeDiagnosticValue(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeDiagnosticValue(nested, depth + 1);
    }
  }
  return out;
}

/**
 * Produces a bounded, credential-scrubbed stack trace for internal structured
 * logs ONLY. Never include stack traces in HTTP responses.
 */
export function sanitizeStackTrace(
  stack: string | undefined,
  maxFrames = 6,
): readonly string[] {
  if (!stack) {
    return [];
  }
  const lines = stack
    .split(/\r?\n/)
    .map((line) => sanitizeDiagnosticString(line.trim()))
    .filter((line) => line.length > 0);

  if (lines.length <= 1) {
    return lines;
  }

  const header = lines[0];
  const frames = lines.slice(1);
  const appFrames = frames.filter((line) => !line.includes('node_modules'));
  const selected = (appFrames.length > 0 ? appFrames : frames).slice(
    0,
    maxFrames,
  );
  return [header, ...selected];
}

export function classifyServiceDomain(path: string): PayLinkServiceDomain {
  const cleanPath = path.split('?')[0] ?? '/';
  if (cleanPath === '/' || cleanPath.startsWith('/health')) {
    return 'infrastructure';
  }
  if (cleanPath.startsWith('/api/v1/auth')) return 'identity-auth';
  if (cleanPath.startsWith('/api/v1/users')) return 'identity-users';
  if (cleanPath.startsWith('/api/v1/kyc-submissions')) return 'identity-kyc';
  if (cleanPath.startsWith('/api/v1/limits')) return 'identity-limits';
  if (cleanPath.startsWith('/api/v1/billers')) return 'biller-catalog';
  if (cleanPath.startsWith('/api/v1/bill-inquiries')) return 'biller-inquiries';
  if (cleanPath.startsWith('/api/v1/wallets')) return 'wallet-financial';
  if (cleanPath.startsWith('/api/v1/ledger')) return 'ledger';
  if (cleanPath.startsWith('/api/v1/fees')) return 'fees';
  if (cleanPath.startsWith('/api/v1/promotions')) return 'promotions';
  if (cleanPath.startsWith('/api/v1/payments')) return 'payments';
  if (cleanPath.startsWith('/api/v1/refunds')) return 'refunds';
  if (cleanPath.startsWith('/api/v1/disputes')) return 'disputes';
  if (cleanPath.startsWith('/api/v1/reconciliation')) return 'reconciliation';
  if (cleanPath.startsWith('/api/v1/audit-logs')) return 'audit';
  return 'unknown';
}

export function classifyErrorCategory(
  status: number,
  code: string,
): DiagnosticErrorCategory {
  if (code.startsWith('BILLER_') && status >= 500) {
    return 'EXTERNAL_BILLER';
  }
  if (code === 'DATABASE_CONFLICT') {
    return 'DATABASE';
  }
  if (code === 'DUPLICATE_IDEMPOTENCY_KEY') {
    return 'IDEMPOTENCY_CONFLICT';
  }
  if (code === 'INVALID_STATE_TRANSITION' || code === 'CONFLICT') {
    return 'STATE_CONFLICT';
  }
  if (status === HttpStatus.UNAUTHORIZED || code === 'UNAUTHORIZED') {
    return 'AUTHENTICATION';
  }
  if (
    status === HttpStatus.FORBIDDEN ||
    code === 'FORBIDDEN' ||
    code === 'ACCOUNT_BLOCKED'
  ) {
    return 'AUTHORIZATION';
  }
  if (status === HttpStatus.BAD_REQUEST || code === 'VALIDATION_ERROR') {
    return 'VALIDATION';
  }
  if (status === HttpStatus.NOT_FOUND || code === 'RESOURCE_NOT_FOUND') {
    return 'NOT_FOUND';
  }
  if (status === HttpStatus.UNPROCESSABLE_ENTITY) {
    return 'BUSINESS_RULE';
  }
  if (status === HttpStatus.SERVICE_UNAVAILABLE) {
    return 'INFRASTRUCTURE';
  }
  return 'UNHANDLED_INTERNAL';
}
