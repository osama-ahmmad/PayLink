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
  @IsString()
  @Length(1, 64)
  fieldName!: string;

  @IsString()
  @Length(1, 120)
  fieldLabel!: string;

  @IsString()
  @Length(1, 32)
  fieldType!: string;

  @IsBoolean()
  isRequired!: boolean;

  @IsOptional()
  @IsString()
  @Length(1, 255)
  validationRegex?: string | null;
}

/**
 * Validated input DTO for creating or configuring a utility biller (FR-06, US-08, UC-10).
 */
export class CreateBillerDto {
  @IsString()
  @Length(2, 32)
  code!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsString()
  @Length(2, 64)
  category!: string;

  @IsEnum(BillerProtocol)
  protocol!: BillerProtocol;

  @IsOptional()
  @IsEnum(BillerStatus)
  status?: BillerStatus;

  @IsObject()
  endpointConfig!: Record<string, unknown>;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BillerServiceSchemaFieldDto)
  serviceSchemas!: BillerServiceSchemaFieldDto[];
}
