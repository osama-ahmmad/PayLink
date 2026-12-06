import { BadRequestException } from '@nestjs/common';
import { createAppValidationPipe } from '../pipes/app-validation.pipe.js';
import { buildPaginatedResult } from '../types/shared-contracts.interface.js';
import { PaginationQueryDto } from './pagination-query.dto.js';

describe('PaginationQueryDto & buildPaginatedResult', () => {
  const pipe = createAppValidationPipe();

  it('applies defaults page=1 and limit=20 when omitted', async () => {
    const result = await pipe.transform(
      {},
      { type: 'query', metatype: PaginationQueryDto },
    );

    expect(result.page).toBe(1);
    expect(result.limit).toBe(20);
  });

  it('rejects page < 1, limit > 100, and unknown query parameters', async () => {
    await expect(
      pipe.transform(
        { page: '0', limit: '20' },
        { type: 'query', metatype: PaginationQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        { page: '1', limit: '101' },
        { type: 'query', metatype: PaginationQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        { page: '1', extraParam: 'nope' },
        { type: 'query', metatype: PaginationQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('calculates totalPages cleanly in buildPaginatedResult', () => {
    expect(buildPaginatedResult(['a', 'b'], 45, 1, 20)).toEqual({
      items: ['a', 'b'],
      meta: {
        page: 1,
        limit: 20,
        totalItems: 45,
        totalPages: 3,
      },
    });
  });
});
