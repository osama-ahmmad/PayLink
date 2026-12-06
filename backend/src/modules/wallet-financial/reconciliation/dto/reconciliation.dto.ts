import { IsDateString, IsString, Length, Matches } from 'class-validator';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for ingesting a daily biller settlement file (FR-26, UC-07).
 */
export class IngestSettlementFileDto {
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @IsString()
  @Length(1, 255)
  fileName!: string;

  @IsString()
  @Length(16, 128)
  fileChecksum!: string;

  @IsDateString()
  businessDate!: string;

  @IsString()
  @Length(1, 512)
  storageKey!: string;
}
