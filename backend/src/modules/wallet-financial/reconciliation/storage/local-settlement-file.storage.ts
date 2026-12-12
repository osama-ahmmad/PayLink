import { readFile, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { SettlementFileStoragePort } from '../interfaces/reconciliation-contracts.interface.js';
import { MAX_SETTLEMENT_BYTES } from '../parsers/settlement-csv.parser.js';

/**
 * Local filesystem adapter for `SettlementFileStoragePort`
 * (`class_diagram.md`: `SettlementFileStorageClient`).
 *
 * Enforces strict path containment within `RECONCILIATION_STORAGE_DIR` (if
 * configured) and rejects path traversal, missing configuration, or oversized
 * files before reading into memory.
 */
@Injectable()
export class LocalSettlementFileStorage implements SettlementFileStoragePort {
  async readSettlementFile(storageKey: string): Promise<string> {
    const rootDir = process.env.RECONCILIATION_STORAGE_DIR?.trim();
    if (!rootDir) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'csvContent must be provided when RECONCILIATION_STORAGE_DIR is not configured',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedKey = storageKey.trim();
    if (
      !normalizedKey ||
      normalizedKey.includes('..') ||
      normalizedKey.includes('\0') ||
      normalizedKey.startsWith('/') ||
      normalizedKey.startsWith('\\') ||
      /^[A-Za-z]:/.test(normalizedKey)
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Unsafe settlement storageKey rejected',
        HttpStatus.BAD_REQUEST,
      );
    }

    const resolvedRoot = resolve(rootDir);
    const resolvedTarget = resolve(resolvedRoot, normalizedKey);
    const rel = relative(resolvedRoot, resolvedTarget);
    if (rel.startsWith('..') || rel === '' || resolve(resolvedRoot, rel) !== resolvedTarget) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Settlement storageKey escapes configured storage root',
        HttpStatus.BAD_REQUEST,
      );
    }

    let fileStats;
    try {
      fileStats = await stat(resolvedTarget);
    } catch {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Settlement file "${normalizedKey}" was not found in configured storage`,
        HttpStatus.NOT_FOUND,
      );
    }

    if (!fileStats.isFile() || fileStats.size > MAX_SETTLEMENT_BYTES) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Settlement file "${normalizedKey}" is not a regular file or exceeds ${MAX_SETTLEMENT_BYTES} bytes`,
        HttpStatus.BAD_REQUEST,
      );
    }

    return readFile(resolvedTarget, 'utf8');
  }
}
