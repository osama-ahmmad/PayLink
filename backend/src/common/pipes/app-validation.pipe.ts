import { ValidationPipe } from '@nestjs/common';

/**
 * Standardized global NestJS ValidationPipe (Section 5.4).
 *
 * - whitelist: strips properties without class-validator decorators
 * - forbidNonWhitelisted: rejects unknown request properties with HTTP 400
 * - transform: instantiates DTO classes and runs class-transformer conversions
 */
export function createAppValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
}
