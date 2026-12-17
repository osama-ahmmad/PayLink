import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { Response } from 'supertest';
import { sanitizeDiagnosticValue } from '../../src/common/diagnostics/log-sanitizer.util.js';
import {
  PayLinkApiClient,
  type ApiRequestOptions,
} from '../api/fixtures/api-client.fixture.js';

export type RootCauseConfidence = 'CONFIRMED' | 'SUSPECTED';

export interface HttpDiagnosticExpectation {
  readonly testId: string;
  readonly role: string;
  readonly method: string;
  readonly endpoint: string;
  readonly expectedStatus: number | readonly number[];
  readonly expectedErrorCode?: string;
}

export interface FailureDiagnosticEvidence {
  readonly testId: string;
  readonly role: string;
  readonly method: string;
  readonly endpoint: string;
  readonly correlationId: string;
  readonly expected: {
    readonly status: number | readonly number[];
    readonly errorCode?: string;
  };
  readonly actual: {
    readonly status: number;
    readonly errorCode?: string;
    readonly body: unknown;
  };
  readonly rootCauseConfidence: RootCauseConfidence;
  readonly rootCauseAnalysis: string;
  readonly timestamp: string;
}

function classifyFailureRootCause(
  expected: number | readonly number[],
  actualStatus: number,
  actualCode?: string,
  expectedCode?: string,
): { confidence: RootCauseConfidence; analysis: string } {
  const expectedStatuses = Array.isArray(expected) ? expected : [expected];
  if (actualStatus >= 500) {
    return {
      confidence: 'CONFIRMED',
      analysis: `Backend returned HTTP ${actualStatus} (${actualCode ?? 'INTERNAL_ERROR'}) instead of expected ${expectedStatuses.join('/')}; inspect server logs by correlationId.`,
    };
  }
  if (
    expectedStatuses.includes(403) &&
    actualStatus >= 200 &&
    actualStatus < 300
  ) {
    return {
      confidence: 'CONFIRMED',
      analysis: `Authorization/RBAC bypass: expected HTTP 403 Forbidden but endpoint succeeded with HTTP ${actualStatus}.`,
    };
  }
  if (
    expectedStatuses.includes(401) &&
    actualStatus >= 200 &&
    actualStatus < 300
  ) {
    return {
      confidence: 'CONFIRMED',
      analysis: `Authentication bypass: expected HTTP 401 Unauthorized but endpoint succeeded with HTTP ${actualStatus}.`,
    };
  }
  if (expectedCode && actualCode && expectedCode !== actualCode) {
    return {
      confidence: 'CONFIRMED',
      analysis: `Domain error code mismatch: expected "${expectedCode}" but received "${actualCode}".`,
    };
  }
  return {
    confidence: 'SUSPECTED',
    analysis: `HTTP status mismatch: expected ${expectedStatuses.join('/')} but received ${actualStatus} (${actualCode ?? 'no domain code'}). Verify test preconditions and route business rules.`,
  };
}

/**
 * Attaches a deterministic traceable `X-Correlation-Id` to Supertest requests
 * and produces sanitized, structured failure diagnostics when assertions fail.
 */
export class DiagnosticApiClient extends PayLinkApiClient {
  constructor(
    httpServer: Server,
    private readonly suiteTag: string = 'qa',
  ) {
    super(httpServer);
  }

  private withCorrelation(options?: ApiRequestOptions): {
    correlationId: string;
    merged: ApiRequestOptions;
  } {
    const existing =
      options?.headers?.['X-Correlation-Id'] ??
      options?.headers?.['x-correlation-id'];
    const correlationId =
      existing ?? `${this.suiteTag}-${randomUUID().slice(0, 12)}`;
    return {
      correlationId,
      merged: {
        ...options,
        headers: {
          ...(options?.headers ?? {}),
          'X-Correlation-Id': correlationId,
        },
      },
    };
  }

  async send(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    options?: ApiRequestOptions,
  ): Promise<{ response: Response; correlationId: string }> {
    const { correlationId, merged } = this.withCorrelation(options);
    let response: Response;
    switch (method) {
      case 'GET':
        response = await this.get(path, merged);
        break;
      case 'POST':
        response = await this.post(path, merged);
        break;
      case 'PATCH':
        response = await this.patch(path, merged);
        break;
      case 'PUT':
        response = await this.put(path, merged);
        break;
      case 'DELETE':
        response = await this.delete(path, merged);
        break;
    }
    return { response, correlationId };
  }
}

/**
 * Asserts HTTP status (and optional PayLink error code) while throwing a rich,
 * sanitized diagnostic error containing testId, endpoint, role, correlationId,
 * expected vs actual, and confirmed vs suspected root-cause classification.
 */
export function assertDiagnosticResponse(
  response: Response,
  expectation: HttpDiagnosticExpectation,
  correlationId?: string,
): void {
  const expectedStatuses = Array.isArray(expectation.expectedStatus)
    ? expectation.expectedStatus
    : [expectation.expectedStatus];

  const body = response.body as
    | { error?: { code?: string }; success?: boolean }
    | undefined;
  const actualCode =
    body && typeof body === 'object' && body.error?.code
      ? String(body.error.code)
      : undefined;

  const statusMatches = expectedStatuses.includes(response.status);
  const codeMatches =
    !expectation.expectedErrorCode ||
    actualCode === expectation.expectedErrorCode;

  if (statusMatches && codeMatches) {
    return;
  }

  const resolvedCorrelationId =
    (response.headers?.['x-correlation-id'] as string | undefined) ??
    correlationId ??
    'unavailable';

  const classification = classifyFailureRootCause(
    expectation.expectedStatus,
    response.status,
    actualCode,
    expectation.expectedErrorCode,
  );

  const evidence: FailureDiagnosticEvidence = {
    testId: expectation.testId,
    role: expectation.role,
    method: expectation.method,
    endpoint: expectation.endpoint,
    correlationId: resolvedCorrelationId,
    expected: {
      status: expectation.expectedStatus,
      ...(expectation.expectedErrorCode
        ? { errorCode: expectation.expectedErrorCode }
        : {}),
    },
    actual: {
      status: response.status,
      ...(actualCode ? { errorCode: actualCode } : {}),
      body: sanitizeDiagnosticValue(response.body),
    },
    rootCauseConfidence: classification.confidence,
    rootCauseAnalysis: classification.analysis,
    timestamp: new Date().toISOString(),
  };

  throw new Error(
    `[QA_DIAGNOSTIC] ${expectation.testId} failed on ${expectation.method} ${expectation.endpoint} (role=${expectation.role}, correlationId=${resolvedCorrelationId})\n` +
      JSON.stringify(evidence, null, 2),
  );
}
