import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  CreateCompletedPaymentRefundDto,
  ListRefundsQueryDto,
  type RefundTransactionDto,
} from './dto/refund.dto.js';
import { RefundsService } from './refunds.service.js';

/**
 * Completed-payment Refunds HTTP controller (FR-27, BR-REF-01, AMB-01, UC-06).
 *
 * Mounted under `/api/v1/refunds`.
 */
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  executeCompletedPaymentRefund(
    @CurrentUser() approver: AuthenticatedUser,
    @Body() dto: CreateCompletedPaymentRefundDto,
    @Req() request: RequestWithUser,
  ): Promise<RefundTransactionDto> {
    return this.refundsService.executeCompletedPaymentRefund(
      approver,
      dto,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  listRefunds(
    @Query() query: ListRefundsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaginatedResult<RefundTransactionDto>> {
    return this.refundsService.listRefunds(query, requester);
  }

  @Get(':id')
  getRefundById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<RefundTransactionDto> {
    return this.refundsService.getRefundByIdForRequester(id, requester);
  }
}
