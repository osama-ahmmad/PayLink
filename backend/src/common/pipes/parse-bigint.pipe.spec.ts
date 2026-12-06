import { BadRequestException } from '@nestjs/common';
import { ParseBigIntPipe } from './parse-bigint.pipe.js';

describe('ParseBigIntPipe', () => {
  const pipe = new ParseBigIntPipe();

  it('parses valid positive integer strings into bigint', () => {
    expect(pipe.transform('1')).toBe(1n);
    expect(pipe.transform('9007199254740993')).toBe(9007199254740993n);
  });

  it.each(['0', '-5', '12.34', 'abc', '', ' 42'])(
    'rejects invalid identifier "%s"',
    (invalidValue) => {
      expect(() => pipe.transform(invalidValue)).toThrow(BadRequestException);
    },
  );
});
