import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

/**
 * Validates and converts route/query identifier parameters to PostgreSQL BigInt
 * primary keys (APR-01). Rejects non-numeric, zero, or negative values.
 */
@Injectable()
export class ParseBigIntPipe implements PipeTransform<string, bigint> {
  transform(value: string): bigint {
    if (typeof value !== 'string' || !POSITIVE_INTEGER_PATTERN.test(value)) {
      throw new BadRequestException('Identifier must be a positive integer');
    }

    return BigInt(value);
  }
}
