import { applyDecorators, type Type } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { DomainErrorCode } from '../exceptions/domain.exception.js';

export class PaginationMetaResponseModel {
  @ApiProperty({ example: 1, minimum: 1 })
  page!: number;

  @ApiProperty({ example: 20, minimum: 1, maximum: 100 })
  limit!: number;

  @ApiProperty({ example: 45, minimum: 0 })
  totalItems!: number;

  @ApiProperty({ example: 3, minimum: 0 })
  totalPages!: number;
}

export class ApiErrorDetailModel {
  @ApiProperty({
    enum: Object.values(DomainErrorCode),
    enumName: 'DomainErrorCode',
    example: DomainErrorCode.VALIDATION_ERROR,
  })
  code!: string;

  @ApiProperty({ example: 'Validation failed' })
  message!: string;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string' },
    example: ['billAmount must be a valid decimal with up to 2 decimal places'],
  })
  details?: string[];
}

export class ApiErrorResponseModel {
  @ApiProperty({ example: false })
  success!: false;

  @ApiProperty({ type: () => ApiErrorDetailModel })
  error!: ApiErrorDetailModel;

  @ApiProperty({
    format: 'date-time',
    example: '2026-12-17T00:00:00.000Z',
  })
  timestamp!: string;

  @ApiProperty({ example: '/api/v1/payments' })
  path!: string;
}

export interface ApiSuccessResponseOptions {
  readonly status?: number;
  readonly description?: string;
  readonly isArray?: boolean;
}

/**
 * Documents standard `/api/v1/...` success envelope `{ success: true, data }`
 * produced at runtime by `ApiResponseInterceptor`.
 */
export function ApiSuccessResponse<TModel extends Type<unknown>>(
  model: TModel,
  options: ApiSuccessResponseOptions = {},
): MethodDecorator {
  const status = options.status ?? 200;
  const description = options.description ?? 'Request succeeded';
  const dataSchema = options.isArray
    ? { type: 'array', items: { $ref: getSchemaPath(model) } }
    : { $ref: getSchemaPath(model) };

  return applyDecorators(
    ApiExtraModels(model),
    ApiResponse({
      status,
      description,
      schema: {
        type: 'object',
        required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: dataSchema,
        },
      },
    }),
  );
}

export interface ApiPaginatedResponseOptions {
  readonly status?: number;
  readonly description?: string;
}

/**
 * Documents standard `/api/v1/...` paginated envelope
 * `{ success: true, data: [...], meta: { page, limit, totalItems, totalPages } }`.
 */
export function ApiPaginatedResponse<TModel extends Type<unknown>>(
  model: TModel,
  options: ApiPaginatedResponseOptions = {},
): MethodDecorator {
  const status = options.status ?? 200;
  const description = options.description ?? 'Paginated list returned';

  return applyDecorators(
    ApiExtraModels(PaginationMetaResponseModel, model),
    ApiResponse({
      status,
      description,
      schema: {
        type: 'object',
        required: ['success', 'data', 'meta'],
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            type: 'array',
            items: { $ref: getSchemaPath(model) },
          },
          meta: { $ref: getSchemaPath(PaginationMetaResponseModel) },
        },
      },
    }),
  );
}

const DEFAULT_ERROR_DESCRIPTIONS: Readonly<Record<number, string>> = {
  400: 'Validation error or malformed path/query parameter',
  401: 'Missing, malformed, invalid, or expired Bearer JWT token',
  403: 'Authenticated caller lacks required role or resource ownership, or account is blocked',
  404: 'Requested resource was not found',
  409: 'Uniqueness, idempotency, or domain state conflict',
  422: 'Business rule violation (e.g., insufficient funds, limit exceeded, velocity blocked, biller disabled)',
  502: 'Upstream external biller returned a bad gateway or malformed protocol response',
  503: 'External dependency or database temporarily unavailable',
  504: 'External biller request timed out',
};

export function ApiErrorResponse(
  status: number,
  description?: string,
): MethodDecorator {
  return applyDecorators(
    ApiExtraModels(ApiErrorResponseModel),
    ApiResponse({
      status,
      description:
        description ??
        DEFAULT_ERROR_DESCRIPTIONS[status] ??
        'Request failed with standardized safe error envelope',
      type: ApiErrorResponseModel,
    }),
  );
}

export function ApiStandardErrorResponses(
  statuses: readonly number[],
  overrides: Readonly<Record<number, string>> = {},
): MethodDecorator {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiErrorResponse(status, overrides[status]),
    ),
  );
}
