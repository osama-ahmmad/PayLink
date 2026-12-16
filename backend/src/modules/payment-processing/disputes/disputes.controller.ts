import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { DisputeTicketResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  ListDisputesQueryDto,
  OpenDisputeTicketDto,
  ResolveDisputeTicketDto,
  type DisputeTicketDto,
} from './dto/dispute.dto.js';
import { DisputesService } from './disputes.service.js';

/**
 * Dispute Tickets HTTP controller (FR-27, US-28, UC-06, APR-04, DEC-09, DEC-11).
 *
 * Mounted under `/api/v1/disputes`.
 */
@ApiTags('Disputes')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('disputes')
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Roles(UserRole.CUSTOMER)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Open a dispute ticket for a completed payment (Customer)',
    description:
      'Registers an independent `DisputeTicket` in `PENDING_SUPPORT_REVIEW` status for a `COMPLETED` payment while keeping the payment state immutable (`FR-27`, `US-28`, `UC-06`, `APR-04`, `DEC-09`). Restricted to `CUSTOMER`.',
  })
  @ApiSuccessResponse(DisputeTicketResponseModel, {
    status: 201,
    description: 'Dispute ticket created',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  openDispute(
    @CurrentUser() customer: AuthenticatedUser,
    @Body() dto: OpenDisputeTicketDto,
    @Req() request: RequestWithUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.openDispute(customer, dto, request.ip ?? null);
  }

  @Roles(UserRole.CUSTOMER)
  @Get('me')
  @ApiOperation({
    summary: 'List own dispute tickets (Customer)',
    description:
      'Returns paginated dispute tickets opened by the authenticated `CUSTOMER` (`FR-27`, `US-28`, `UC-06`).',
  })
  @ApiPaginatedResponse(DisputeTicketResponseModel, {
    description: 'Paginated list of own dispute tickets returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listMyDisputes(
    @CurrentUser() customer: AuthenticatedUser,
    @Query() query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    return this.disputesService.listMyDisputes(customer, query);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List all dispute tickets (Support / Admin)',
    description:
      'Returns paginated customer dispute tickets across the platform (`FR-27`, `UC-06`, `DEC-11`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiPaginatedResponse(DisputeTicketResponseModel, {
    description: 'Paginated dispute tickets returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listDisputes(
    @Query() query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    return this.disputesService.listDisputes(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get dispute ticket by ID',
    description:
      'Returns a single `DisputeTicket` and any linked `RefundTransaction` (`FR-27`, `UC-06`). Accessible to the ticket owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Dispute ticket ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '501',
  })
  @ApiSuccessResponse(DisputeTicketResponseModel, {
    status: 200,
    description: 'Dispute ticket returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getDisputeById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.getDisputeByIdForRequester(id, requester);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Patch(':id/approve')
  @ApiOperation({
    summary: 'Approve dispute ticket and execute bill-amount refund (Support / Admin)',
    description:
      'Approves a pending dispute ticket and triggers a linked `RefundTransaction` for the bill amount only (service fee and agent commission retained) (`FR-27`, `UC-06`, `APR-04`, `DEC-11`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Dispute ticket ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '501',
  })
  @ApiSuccessResponse(DisputeTicketResponseModel, {
    status: 200,
    description: 'Dispute ticket approved and linked refund executed',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409, 422])
  approveDispute(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() reviewer: AuthenticatedUser,
    @Body() dto: ResolveDisputeTicketDto,
    @Req() request: RequestWithUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.approveDispute(
      id,
      reviewer,
      dto,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Patch(':id/reject')
  @ApiOperation({
    summary: 'Reject dispute ticket with justification (Support / Admin)',
    description:
      'Marks a pending dispute ticket `REJECTED` with zero ledger movement, writes an audit record, and enqueues customer notification (`FR-27`, `UC-06` Alt 4a, `APR-04`, `DEC-11`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Dispute ticket ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '501',
  })
  @ApiSuccessResponse(DisputeTicketResponseModel, {
    status: 200,
    description: 'Dispute ticket rejected',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  rejectDispute(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() reviewer: AuthenticatedUser,
    @Body() dto: ResolveDisputeTicketDto,
    @Req() request: RequestWithUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.rejectDispute(
      id,
      reviewer,
      dto,
      request.ip ?? null,
    );
  }
}
