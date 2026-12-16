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
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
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
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import {
  BillerCallbackAckResponseModel,
  DueRetriesBatchResultResponseModel,
  PaymentDetailResponseModel,
  PaymentStateHistoryItemResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post()
  @ApiOperation({
    summary: 'Initiate a utility bill payment (Customer / Agent)',
    description:
      'Executes idempotent payment orchestration (`FR-09`–`FR-13`, `FR-17`, `UC-01`, `UC-02`, `UC-04`, `UC-05`). Runs the 4-step `FraudModule` Chain of Responsibility (`AccountStatus` -> `SinglePaymentLimit` -> `RollingDailyLimit` -> `VelocityLimit` 5-in-60s), atomically holds funds via double-entry ledger, dispatches to the biller adapter (`ElectroCo`, `AquaCo`, `TopUpNet`, `NetCo`), settles or auto-releases held funds, and enqueues asynchronous SMS/Push notifications (`FR-22`). Returns `200 OK` for `COMPLETED`/`REFUNDED`/idempotent replay or `202 Accepted` for `UNKNOWN` (10s timeout), `SENT_TO_BILLER` (async TopUpNet/NetCo), or `INITIATED` (Agent Mode 2 OTP required).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique client-generated idempotency key preventing double-charging on retries (`FR-10`, `BR-PAY-03`)',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description:
      'Payment reached terminal state (`COMPLETED` or `REFUNDED`) or idempotent replay returned',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 202,
    description:
      'Payment accepted for asynchronous completion (`UNKNOWN`, `SENT_TO_BILLER`, or `INITIATED` awaiting customer OTP)',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409, 422])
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

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List payments (scoped by role)',
    description:
      'Returns paginated payment records (`FR-20`, `US-25`, `UC-12`). `CUSTOMER` and `AGENT` see only their own payments; `SUPPORT` and `ADMIN` can search across all payments.',
  })
  @ApiPaginatedResponse(PaymentDetailResponseModel, {
    description: 'Paginated list of payments returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listPayments(
    @Query() query: ListPaymentsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaginatedResult<PaymentDetailDto>> {
    return this.paymentsService.listPayments(query, requester);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('reference/:paymentReference')
  @ApiOperation({
    summary: 'Get payment details by unique reference',
    description:
      'Searches a payment by its unique `paymentReference`, returning full lifecycle history, callbacks, refunds, and dispute details (`FR-20`, `US-25`, `UC-12`). Accessible to the owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'paymentReference',
    description: 'Unique PayLink payment reference',
    example: 'PAY-20261217-0001',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description: 'Payment aggregate returned',
  })
  @ApiStandardErrorResponses([401, 403, 404])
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
  @ApiOperation({
    summary: 'Receive asynchronous biller webhook callback',
    description:
      'Public webhook receiver for asynchronous billers such as `TopUpNet` (`FR-14`, `US-19`, `BR-BIL-04`). Authenticated via HMAC-SHA256 signature verification (`X-Biller-Signature`), deduplicates repeated `externalEventId` callbacks idempotently, settles or refunds held funds, and enqueues customer notifications.',
  })
  @ApiParam({
    name: 'billerCode',
    description: 'Unique biller code (e.g., TOPUPNET)',
    example: 'TOPUPNET',
  })
  @ApiHeader({
    name: 'X-Biller-Signature',
    required: true,
    description: 'HMAC-SHA256 cryptographic signature computed over the callback payload',
    example: 'sha256=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  })
  @ApiSuccessResponse(BillerCallbackAckResponseModel, {
    status: 200,
    description: 'Biller callback verified and processed (or deduplicated)',
  })
  @ApiStandardErrorResponses([400, 401, 404, 409, 422])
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

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post('retries/process-due')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Process due UNKNOWN payment status retries (Support / Admin)',
    description:
      'Triggers re-querying of due `UNKNOWN` payments following the 1m / 5m / 15m retry policy (`FR-13`, `BR-BIL-02`, `UC-05`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiSuccessResponse(DueRetriesBatchResultResponseModel, {
    status: 200,
    description: 'Due retry batch executed',
  })
  @ApiStandardErrorResponses([401, 403])
  processDueRetries(): Promise<DueRetriesBatchResultDto> {
    return this.paymentsService.processDueUnknownRetries();
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  @ApiOperation({
    summary: 'Get payment details by ID',
    description:
      'Returns full payment aggregate by BigInt ID (`FR-20`, `UC-12`). Accessible to the payment owner/agent initiator, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Payment ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description: 'Payment aggregate returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.findByIdForRequester(id, requester);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id/history')
  @ApiOperation({
    summary: 'Get payment state transition history',
    description:
      'Returns the ordered state machine transition log (`INITIATED -> FUNDS_HELD -> SENT_TO_BILLER -> COMPLETED / FAILED / UNKNOWN -> REFUNDED`) for a payment (`FR-11`, `FR-20`, `UC-12`).',
  })
  @ApiParam({
    name: 'id',
    description: 'Payment ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(PaymentStateHistoryItemResponseModel, {
    status: 200,
    isArray: true,
    description: 'Ordered payment state history returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getStateHistory(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<readonly PaymentStateHistoryItemDto[]> {
    return this.paymentsService.getPaymentStateHistory(id, requester);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.AGENT)
  @Post(':id/approve-otp')
  @ApiOperation({
    summary: 'Approve agent-assisted customer wallet payment with OTP (Agent)',
    description:
      'Submits the customer 6-digit OTP to authorize an `INITIATED` Agent Mode 2 payment (`FR-17`, `UC-02` Mode 2), executing funds hold, biller dispatch, and 40% agent commission settlement upon completion.',
  })
  @ApiParam({
    name: 'id',
    description: 'Pending payment ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description: 'OTP verified and payment reached terminal state (`COMPLETED` or `REFUNDED`)',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 202,
    description: 'OTP verified and payment accepted asynchronously (`UNKNOWN` or `SENT_TO_BILLER`)',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409, 422])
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

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post(':id/refund-check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Re-query an UNKNOWN payment status with biller (Support / Admin)',
    description:
      'Manually triggers a status inquiry against the external biller for an `UNKNOWN` payment and settles or releases held funds accordingly (`FR-13`, `BR-BIL-02`, `UC-05`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Payment ID in UNKNOWN status (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description: 'Biller status check completed and payment updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  requeryUnknownPayment(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    return this.paymentsService.requeryUnknownPayment(id, actor);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post(':id/release-hold')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Retry held-funds release for a FAILED payment (Support / Admin)',
    description:
      'Recovery endpoint for `UC-04` Exception 4a (`FR-12`): releases locked held funds back to `availableBalance` and transitions a `FAILED` payment to `REFUNDED` if automatic reversal was interrupted.',
  })
  @ApiParam({
    name: 'id',
    description: 'Payment ID in FAILED status (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(PaymentDetailResponseModel, {
    status: 200,
    description: 'Held funds released and payment transitioned to REFUNDED',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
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
