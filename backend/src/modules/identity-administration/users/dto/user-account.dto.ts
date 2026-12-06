import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

/**
 * Validated input DTO for customer self-registration (FR-01, US-01, UC-08).
 */
export class RegisterCustomerDto {
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @IsString()
  @Length(2, 120)
  fullName!: string;

  @IsString()
  @Length(8, 128)
  password!: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for support/admin manual account block or unblock (FR-21, US-29).
 */
export class UpdateAccountBlockDto {
  @IsBoolean()
  blocked!: boolean;

  @IsString()
  @Length(5, 500)
  rationale!: string;
}
