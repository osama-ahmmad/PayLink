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
@Controller('disputes')
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Roles(UserRole.CUSTOMER)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  openDispute(
    @CurrentUser() customer: AuthenticatedUser,
    @Body() dto: OpenDisputeTicketDto,
    @Req() request: RequestWithUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.openDispute(customer, dto, request.ip ?? null);
  }

  @Roles(UserRole.CUSTOMER)
  @Get('me')
  listMyDisputes(
    @CurrentUser() customer: AuthenticatedUser,
    @Query() query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    return this.disputesService.listMyDisputes(customer, query);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  listDisputes(
    @Query() query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    return this.disputesService.listDisputes(query);
  }

  @Get(':id')
  getDisputeById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<DisputeTicketDto> {
    return this.disputesService.getDisputeByIdForRequester(id, requester);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Patch(':id/approve')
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
