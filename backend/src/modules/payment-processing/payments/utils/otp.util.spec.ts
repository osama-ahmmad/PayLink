import { generateSixDigitOtp, hashOtp, verifyOtpHash } from './otp.util.js';

describe('otp.util', () => {
  it('generates 6-digit numeric OTPs and verifies salted scrypt hashes in constant time', () => {
    const otp = generateSixDigitOtp();
    expect(otp).toMatch(/^\d{6}$/);

    const hashA = hashOtp(otp);
    const hashB = hashOtp(otp);
    expect(hashA).not.toBe(hashB);
    expect(hashA).not.toContain(otp);

    expect(verifyOtpHash(otp, hashA)).toBe(true);
    expect(verifyOtpHash(otp, hashB)).toBe(true);
    expect(verifyOtpHash('000000' === otp ? '999999' : '000000', hashA)).toBe(
      false,
    );
    expect(verifyOtpHash(otp, 'malformed-hash')).toBe(false);
  });
});
