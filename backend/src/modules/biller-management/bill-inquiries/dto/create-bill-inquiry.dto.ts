import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for executing a utility bill inquiry (FR-08, US-11, US-12, APR-07).
 *
 * Approved rule (APR-07): billerId is mandatory on every BillInquiry.
 * JSON payloads pass BigInt IDs as positive integer strings to avoid IEEE 754 precision loss.
 */
export class CreateBillInquiryDto {
  @ApiProperty({
    description: 'Mandatory target biller ID (positive integer string per APR-07)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @ApiProperty({
    description: 'Customer utility account / meter / subscriber reference',
    minLength: 1,
    maxLength: 128,
    example: '123456789012',
  })
  @IsString()
  @Length(1, 128)
  billReference!: string;

  @ApiPropertyOptional({
    description: 'Additional biller-specific input parameters validated against BillerServiceSchema',
    type: 'object',
    additionalProperties: true,
    example: { meter_number: '123456789012' },
  })
  @IsOptional()
  @IsObject()
  parameters?: Record<string, unknown>;
}
