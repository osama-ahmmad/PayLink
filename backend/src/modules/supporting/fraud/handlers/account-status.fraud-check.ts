import { HttpStatus } from '@nestjs/common';
import { AccountStatus } from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { UsersService } from '../../../identity-administration/users/users.service.js';
import type { FraudCheckContext } from '../interfaces/fraud-check.interface.js';
import { AbstractFraudCheckHandler } from './abstract-fraud-check.handler.js';

/**
 * Fraud Check #1 — Account Status Check (FR-19, FR-21, UC-09, BR-FRD-01).
 *
 * - Loads fresh user state inside `context.tx` so concurrent status mutations are visible.
 * - Rejects `DEACTIVATED` / soft-deleted and `MANUALLY_BLOCKED` accounts (`403 ACCOUNT_BLOCKED`).
 * - Rejects actively `VELOCITY_BLOCKED` accounts (`422 VELOCITY_BLOCKED`).
 * - Auto-unblocks expired `VELOCITY_BLOCKED` accounts conditionally without ever
 *   clearing an independent `MANUALLY_BLOCKED` or `DEACTIVATED` status.
 */
export class AccountStatusFraudCheck extends AbstractFraudCheckHandler {
  readonly name = 'AccountStatusFraudCheck';

  constructor(private readonly usersService: UsersService) {
    super();
  }

  protected async check(context: FraudCheckContext): Promise<void> {
    let user = await this.usersService.findById(context.userId, context.tx);
    if (!user) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'User account not found',
        HttpStatus.NOT_FOUND,
      );
    }

    if (
      user.status === AccountStatus.DEACTIVATED ||
      user.deletedAt !== null
    ) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'Account is deactivated and cannot initiate payments',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.status === AccountStatus.MANUALLY_BLOCKED) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'Account is manually blocked and cannot initiate payments',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.status === AccountStatus.VELOCITY_BLOCKED) {
      if (
        user.velocityBlockedUntil !== null &&
        user.velocityBlockedUntil.getTime() > context.now.getTime()
      ) {
        throw new DomainException(
          DomainErrorCode.VELOCITY_BLOCKED,
          `Account is temporarily velocity-blocked until ${user.velocityBlockedUntil.toISOString()}`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const refreshed = await this.usersService.clearExpiredVelocityBlock(
        user.id,
        context.now,
        context.tx,
        context.ipAddress,
      );
      if (!refreshed) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        refreshed.status === AccountStatus.DEACTIVATED ||
        refreshed.deletedAt !== null ||
        refreshed.status === AccountStatus.MANUALLY_BLOCKED
      ) {
        throw new DomainException(
          DomainErrorCode.ACCOUNT_BLOCKED,
          'Account is blocked or deactivated and cannot initiate payments',
          HttpStatus.FORBIDDEN,
        );
      }

      if (
        refreshed.status === AccountStatus.VELOCITY_BLOCKED &&
        refreshed.velocityBlockedUntil !== null &&
        refreshed.velocityBlockedUntil.getTime() > context.now.getTime()
      ) {
        throw new DomainException(
          DomainErrorCode.VELOCITY_BLOCKED,
          `Account is temporarily velocity-blocked until ${refreshed.velocityBlockedUntil.toISOString()}`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      user = refreshed;
    }

    context.user = user;
    if (context.payerWalletId === null && user.walletId !== null) {
      context.payerWalletId = user.walletId;
    }
  }
}
