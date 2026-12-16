import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import {
  BillerProtocol,
  BillerStatus,
} from '../../../../common/enums/domain.enums.js';

export class BillerServiceSchemaFieldDto {
  @ApiProperty({
    description: 'Machine-readable input field key',
    minLength: 1,
    maxLength: 64,
    example: 'meter_number',
  })
  @IsString()
  @Length(1, 64)
  fieldName!: string;

  @ApiProperty({
    description: 'Human-readable field label shown to customers/agents',
    minLength: 1,
    maxLength: 120,
    example: 'Electricity Meter Number',
  })
  @IsString()
  @Length(1, 120)
  fieldLabel!: string;

  @ApiProperty({
    description: 'Logical input type (e.g., STRING, NUMBER)',
    minLength: 1,
    maxLength: 32,
    example: 'STRING',
  })
  @IsString()
  @Length(1, 32)
  fieldType!: string;

  @ApiProperty({
    description: 'Whether this input parameter is mandatory for inquiry/payment',
    example: true,
  })
  @IsBoolean()
  isRequired!: boolean;

  @ApiPropertyOptional({
    description: 'Optional ECMAScript regex pattern to validate the input value',
    minLength: 1,
    maxLength: 255,
    nullable: true,
    example: '^[0-9]{10,14}$',
  })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  validationRegex?: string | null;
}

/**
 * Validated input DTO for creating or configuring a utility biller (FR-06, US-08, UC-10).
 */
export class CreateBillerDto {
  @ApiProperty({
    description: 'Unique immutable biller code',
    minLength: 2,
    maxLength: 32,
    example: 'ELECTROCO',
  })
  @IsString()
  @Length(2, 32)
  code!: string;

  @ApiProperty({
    description: 'Display name of the utility biller',
    minLength: 2,
    maxLength: 120,
    example: 'ElectroCo Electricity',
  })
  @IsString()
  @Length(2, 120)
  name!: string;

  @ApiProperty({
    description: 'Utility service category',
    minLength: 2,
    maxLength: 64,
    example: 'ELECTRICITY',
  })
  @IsString()
  @Length(2, 64)
  category!: string;

  @ApiProperty({
    description: 'External integration protocol adapter type',
    enum: BillerProtocol,
    enumName: 'BillerProtocol',
    example: BillerProtocol.REST_SYNC,
  })
  @IsEnum(BillerProtocol)
  protocol!: BillerProtocol;

  @ApiPropertyOptional({
    description: 'Initial biller activation status (defaults to ACTIVE)',
    enum: BillerStatus,
    enumName: 'BillerStatus',
    example: BillerStatus.ACTIVE,
  })
  @IsOptional()
  @IsEnum(BillerStatus)
  status?: BillerStatus;

  @ApiProperty({
    description: 'Protocol-specific endpoint configuration object (secrets redacted in responses)',
    type: 'object',
    additionalProperties: true,
    example: { mode: 'HTTP', baseUrl: 'http://mock-electroco:4001', timeoutMs: 10000 },
  })
  @IsObject()
  endpointConfig!: Record<string, unknown>;

  @ApiProperty({
    description: 'Required input field definitions for this biller (minimum 1)',
    type: () => [BillerServiceSchemaFieldDto],
    minItems: 1,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BillerServiceSchemaFieldDto)
  serviceSchemas!: BillerServiceSchemaFieldDto[];
}
