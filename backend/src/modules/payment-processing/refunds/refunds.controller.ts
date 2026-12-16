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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { RefundTransactionResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Refunds')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Execute a completed-payment refund (Support / Admin)',
    description:
      'Creates a separate linked `RefundTransaction` crediting ONLY the `billAmount` back to the customer wallet while retaining service fees and agent commissions (`FR-27`, `BR-REF-01`, `AMB-01`, `UC-06`). Preserves original `Payment.status = COMPLETED`, notifies the external biller, logs audit records, and enqueues customer notification. Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiSuccessResponse(RefundTransactionResponseModel, {
    status: 201,
    description: 'Completed-payment refund executed',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409, 422])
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
  @ApiOperation({
    summary: 'List refund transactions (scoped by role)',
    description:
      'Returns paginated `RefundTransaction` records (`FR-27`, `UC-06`, `UC-12`). `CUSTOMER` and `AGENT` see only refunds linked to their own payments; `SUPPORT` and `ADMIN` see all.',
  })
  @ApiPaginatedResponse(RefundTransactionResponseModel, {
    description: 'Paginated refund transactions returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listRefunds(
    @Query() query: ListRefundsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<PaginatedResult<RefundTransactionDto>> {
    return this.refundsService.listRefunds(query, requester);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get refund transaction by ID',
    description:
      'Retrieves a single `RefundTransaction` by BigInt ID (`FR-27`, `UC-06`). Accessible to the payment owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Refund transaction ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '601',
  })
  @ApiSuccessResponse(RefundTransactionResponseModel, {
    status: 200,
    description: 'Refund transaction returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getRefundById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<RefundTransactionDto> {
    return this.refundsService.getRefundByIdForRequester(id, requester);
  }
}
