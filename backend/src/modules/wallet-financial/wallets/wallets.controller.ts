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
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import { ListLedgerEntriesQueryDto } from '../ledger/dto/ledger-query.dto.js';
import type { WalletLedgerEntryView } from '../ledger/interfaces/ledger-posting.interface.js';
import {
  AgentCashTopUpDto,
  type AgentWalletSummaryDto,
  ListWalletFundingsQueryDto,
  SimulatedCardTopUpDto,
  type WalletDetailsDto,
  type WalletFundingResponseDto,
  type WalletFundingResultDto,
} from './dto/wallet-topup.dto.js';
import { WalletsService } from './wallets.service.js';

/**
 * Wallets, Wallet Funding / Top-up & Agent Wallet Operations HTTP controller
 * (FR-03, FR-04, FR-05, FR-17, US-04..07, UC-02, UC-03).
 *
 * Mounted under `/api/v1/wallets`.
 * Static routes (`me`, `agent/...`) are registered ahead of `:id` parameter routes.
 */
@Controller('wallets')
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me')
  getOwnWallet(@CurrentUser() actor: AuthenticatedUser): Promise<WalletDetailsDto> {
    return this.walletsService.getOwnWalletDetails(actor);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me/transactions')
  listOwnWalletTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    return this.walletsService.listOwnWalletTransactions(actor, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me/fundings')
  listOwnFundingTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListWalletFundingsQueryDto,
  ): Promise<PaginatedResult<WalletFundingResponseDto>> {
    return this.walletsService.listOwnFundingTransactions(actor, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post('me/top-ups/card')
  @HttpCode(HttpStatus.OK)
  topUpBySimulatedCard(
    @CurrentUser() actor: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: SimulatedCardTopUpDto,
    @Req() request: RequestWithUser,
  ): Promise<WalletFundingResultDto> {
    return this.walletsService.topUpBySimulatedCard(
      actor,
      idempotencyKey ?? '',
      dto,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.AGENT)
  @Post('agent/cash-top-up')
  @HttpCode(HttpStatus.OK)
  topUpByAgentCash(
    @CurrentUser() agent: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: AgentCashTopUpDto,
    @Req() request: RequestWithUser,
  ): Promise<WalletFundingResultDto> {
    return this.walletsService.topUpByAgentCash(
      agent,
      idempotencyKey ?? '',
      dto,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.AGENT)
  @Get('agent/summary')
  getAgentWalletSummary(
    @CurrentUser() agent: AuthenticatedUser,
  ): Promise<AgentWalletSummaryDto> {
    return this.walletsService.getAgentWalletSummary(agent);
  }

  @Roles(UserRole.AGENT)
  @Get('agent/commissions')
  listAgentCommissions(
    @CurrentUser() agent: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    return this.walletsService.listAgentCommissions(agent, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  getWalletById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<WalletDetailsDto> {
    return this.walletsService.getWalletByIdForRequester(id, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id/transactions')
  getWalletTransactionsById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    return this.walletsService.getWalletTransactionsForRequester(
      id,
      requester,
      query,
    );
  }
}
