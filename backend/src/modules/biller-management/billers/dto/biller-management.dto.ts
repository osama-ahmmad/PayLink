import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  BillerProtocol,
  BillerStatus,
} from '../../../../common/enums/domain.enums.js';
import { BillerServiceSchemaFieldDto } from './create-biller.dto.js';

/**
 * Query DTO for listing billers in the catalog or admin console (FR-06, FR-07, US-10).
 */
export class ListBillersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  category?: string;

  @IsOptional()
  @IsEnum(BillerProtocol)
  protocol?: BillerProtocol;

  @IsOptional()
  @IsEnum(BillerStatus)
  status?: BillerStatus;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  search?: string;
}

/**
 * Admin DTO for updating mutable biller configuration attributes (FR-06, US-08, UC-10).
 * Primary key (`id`) and unique immutable identifier (`code`) cannot be updated.
 */
export class UpdateBillerDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(2, 64)
  category?: string;

  @IsOptional()
  @IsEnum(BillerProtocol)
  protocol?: BillerProtocol;

  @IsOptional()
  @IsObject()
  endpointConfig?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @Length(3, 500)
  rationale?: string;
}

/**
 * Admin DTO for activating or disabling a biller (FR-06, US-09, UC-10).
 */
export class UpdateBillerStatusDto {
  @IsEnum(BillerStatus)
  status!: BillerStatus;

  @IsString()
  @Length(3, 500)
  rationale!: string;
}

/**
 * Admin DTO for replacing a biller's service input schema definitions (FR-06, FR-07, UC-10).
 */
export class UpdateBillerServiceSchemasDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BillerServiceSchemaFieldDto)
  serviceSchemas!: BillerServiceSchemaFieldDto[];

  @IsOptional()
  @IsString()
  @Length(3, 500)
  rationale?: string;
}

/**
 * Public DTO representing a single input field schema for a biller service (FR-07, US-10).
 */
export interface BillerServiceSchemaResponseDto {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly fieldName: string;
  readonly fieldLabel: string;
  readonly fieldType: string;
  readonly isRequired: boolean;
  readonly validationRegex: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Customer / Agent catalog view of a biller (FR-07, US-10).
 * Never exposes internal `endpointConfig` or integration credentials.
 */
export interface BillerCatalogResponseDto {
  readonly id: bigint;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly protocol: BillerProtocol;
  readonly status: BillerStatus;
  readonly serviceSchemas: readonly BillerServiceSchemaResponseDto[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Administrative view of a biller (FR-06, US-08, US-09, UC-10).
 * Includes sanitized `endpointConfig` with any secret-like keys redacted.
 */
export interface BillerAdminResponseDto extends BillerCatalogResponseDto {
  readonly endpointConfig: Record<string, unknown>;
}

/**
 * Internal cross-module contract returned by `BillersService` to authorized
 * PayLink domain services (`BillInquiriesService`, `PaymentsService`,
 * `RefundsService`, `FeesService`, `PromotionsService`, `ReconciliationService`).
 */
export interface BillerContextDto {
  readonly id: bigint;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly protocol: BillerProtocol;
  readonly status: BillerStatus;
  readonly endpointConfig: Record<string, unknown>;
  readonly serviceSchemas: readonly BillerServiceSchemaResponseDto[];
}
