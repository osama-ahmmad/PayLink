import { hashPassword, verifyPassword } from './password-hasher.util.js';

describe('password-hasher.util', () => {
  it('hashes passwords with unique random salts and verifies matching plaintext', async () => {
    const plain = 'Str0ng!PayLinkPass';
    const hashA = await hashPassword(plain);
    const hashB = await hashPassword(plain);

    expect(hashA).not.toBe(plain);
    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]+\$[0-9a-f]+$/u);
    expect(hashA).not.toBe(hashB);

    await expect(verifyPassword(plain, hashA)).resolves.toBe(true);
    await expect(verifyPassword(plain, hashB)).resolves.toBe(true);
  });

  it('rejects non-matching passwords and malformed stored hashes', async () => {
    const hash = await hashPassword('CorrectPassword123!');

    await expect(verifyPassword('WrongPassword123!', hash)).resolves.toBe(
      false,
    );
    await expect(verifyPassword('CorrectPassword123!', '')).resolves.toBe(
      false,
    );
    await expect(
      verifyPassword('CorrectPassword123!', 'plaintext-not-hashed'),
    ).resolves.toBe(false);
    await expect(
      verifyPassword('CorrectPassword123!', 'scrypt$0$8$1$abcd$ef01'),
    ).resolves.toBe(false);
  });
});
