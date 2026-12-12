import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';
import { LocalSettlementFileStorage } from './local-settlement-file.storage.js';

describe('LocalSettlementFileStorage', () => {
  const previousStorageDir = process.env.RECONCILIATION_STORAGE_DIR;
  let tempRoot: string;

  beforeAll(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'paylink-recon-storage-'));
    await writeFile(
      join(tempRoot, 'valid.csv'),
      'payment_reference,amount,status\nPAY-1,100.00,PAID',
      'utf8',
    );
  });

  afterAll(async () => {
    if (previousStorageDir === undefined) {
      delete process.env.RECONCILIATION_STORAGE_DIR;
    } else {
      process.env.RECONCILIATION_STORAGE_DIR = previousStorageDir;
    }
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('reads a valid settlement file within RECONCILIATION_STORAGE_DIR', async () => {
    process.env.RECONCILIATION_STORAGE_DIR = tempRoot;
    const storage = new LocalSettlementFileStorage();
    const content = await storage.readSettlementFile('valid.csv');
    expect(content).toContain('PAY-1,100.00,PAID');
  });

  it('rejects path traversal, absolute paths, missing storage dir config, and missing files', async () => {
    delete process.env.RECONCILIATION_STORAGE_DIR;
    const storage = new LocalSettlementFileStorage();

    await expect(storage.readSettlementFile('valid.csv')).rejects.toMatchObject(
      {
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      },
    );

    process.env.RECONCILIATION_STORAGE_DIR = tempRoot;
    await expect(
      storage.readSettlementFile('../outside.csv'),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });

    await expect(
      storage.readSettlementFile('/etc/passwd'),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });

    await expect(
      storage.readSettlementFile('missing.csv'),
    ).rejects.toMatchObject({
      code: DomainErrorCode.RESOURCE_NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });
  });
});
