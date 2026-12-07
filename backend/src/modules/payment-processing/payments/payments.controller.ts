import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  ApproveAgentPaymentOtpDto,
  InitiatePaymentDto,
  ListPaymentsQueryDto,
  ReceiveBillerCallbackBodyDto,
  type BillerCallbackAckDto,
  type DueRetriesBatchResultDto,
  type PaymentDetailDto,
  type PaymentStateHistoryItemDto,
} from './dto/payment.dto.js';
import { PaymentsService } from './payments.service.js';

/**
 * Payment Orchestration, State Management, Callbacks & Retry HTTP controller
 * (`FR-09`–`FR-15`, `FR-17`, `FR-20`, `UC-01`, `UC-02`, `UC-04`, `UC-05`, `UC-12`).
 *
 * Mounted under `/api/v1/payments`. Protected by global `BearerAuthGuard` and
 * `RolesGuard`; only `POST /api/v1/payments/callbacks/:billerCode` is `@Public()`
 * (authenticated via biller callback signature verification).
 */
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post()
  async initiatePayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: InitiatePaymentDto,
    @Req() request: RequestWithUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PaymentDetailDto> {
    const result = await this.paymentsService.initiatePayment(
      actor,
      idempotencyKey ?? '',
      dto,
      request.ip ?? null,
    );
    response.status(result.httpStatus);
    return result.payment;
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  listPayments(
    @Query() query: ListPaymentsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaginatedResult<PaymentDetailDto>> {
    return this.paymentsService.listPayments(query, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('reference/:paymentReference')
  getByReference(
    @Param('paymentReference') paymentReference: string,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.findByReferenceForRequester(
      paymentReference,
      requester,
    );
  }

  @Public()
  @Post('callbacks/:billerCode')
  @HttpCode(HttpStatus.OK)
  receiveBillerCallback(
    @Param('billerCode') billerCode: string,
    @Body() body: ReceiveBillerCallbackBodyDto,
    @Req() request: RequestWithUser,
  ): Promise<BillerCallbackAckDto> {
    if (
      body.billerCode !== undefined &&
      body.billerCode.trim() !== billerCode.trim()
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Body billerCode does not match route parameter billerCode',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.paymentsService.processBillerCallback(
      {
        billerCode: billerCode.trim(),
        externalEventId: body.externalEventId,
        externalTransactionReference: body.externalTransactionReference,
        eventType: body.eventType,
        payload: body.payload,
        signatureValid: body.signatureValid,
      },
      request.headers,
    );
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post('retries/process-due')
  @HttpCode(HttpStatus.OK)
  processDueRetries(): Promise<DueRetriesBatchResultDto> {
    return this.paymentsService.processDueUnknownRetries();
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  getById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.findByIdForRequester(id, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id/history')
  getStateHistory(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<readonly PaymentStateHistoryItemDto[]> {
    return this.paymentsService.getPaymentStateHistory(id, requester);
  }

  @Roles(UserRole.AGENT)
  @Post(':id/approve-otp')
  async approveAgentPaymentOtp(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ApproveAgentPaymentOtpDto,
    @Req() request: RequestWithUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PaymentDetailDto> {
    const result = await this.paymentsService.approveAgentPaymentOtp(
      id,
      actor,
      dto,
      request.ip ?? null,
    );
    response.status(result.httpStatus);
    return result.payment;
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post(':id/refund-check')
  @HttpCode(HttpStatus.OK)
  requeryUnknownPayment(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.requeryUnknownPayment(id, actor);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post(':id/release-hold')
  @HttpCode(HttpStatus.OK)
  retryFailedHoldRelease(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: RequestWithUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.retryFailedHoldRelease(
      id,
      actor,
      request.ip ?? null,
    );
  }
}
