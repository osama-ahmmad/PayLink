import { IsString, Length } from 'class-validator';

/**
 * Validated input DTO for JWT authentication (ASM-07, NFR-SEC-01).
 */
export class LoginCredentialsDto {
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @IsString()
  @Length(8, 128)
  password!: string;
}
