import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/**
 * Validated input DTO for JWT authentication (ASM-07, NFR-SEC-01).
 */
export class LoginCredentialsDto {
  @ApiProperty({
    description: 'Registered account phone number',
    minLength: 10,
    maxLength: 20,
    example: '01012345678',
  })
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @ApiProperty({
    description: 'Account password',
    minLength: 8,
    maxLength: 128,
    format: 'password',
    example: 'StrongPass!123',
  })
  @IsString()
  @Length(8, 128)
  password!: string;
}
