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
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import {
  AgentWalletSummaryResponseModel,
  WalletDetailsResponseModel,
  WalletFundingResponseModel,
  WalletFundingResultResponseModel,
  WalletLedgerEntryResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Wallets')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('wallets')
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me')
  @ApiOperation({
    summary: 'Get own wallet balances (Customer / Agent)',
    description:
      'Returns the caller wallet with exact `availableBalance` and `heldBalance` derived dynamically from immutable double-entry ledger records (`FR-03`, `FR-05`, `US-04`, `BR-FIN-02`). Remains accessible during `VELOCITY_BLOCKED` (`BR-FRD-01`).',
  })
  @ApiSuccessResponse(WalletDetailsResponseModel, {
    status: 200,
    description: 'Own wallet details and ledger-derived balances returned',
  })
  @ApiStandardErrorResponses([401, 403, 404])
  getOwnWallet(@CurrentUser() actor: AuthenticatedUser): Promise<WalletDetailsDto> {
    return this.walletsService.getOwnWalletDetails(actor);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me/transactions')
  @ApiOperation({
    summary: 'List own wallet ledger transactions (Customer / Agent)',
    description:
      'Returns paginated immutable double-entry ledger entries for the caller wallet (`FR-03`, `FR-05`, `US-05`).',
  })
  @ApiPaginatedResponse(WalletLedgerEntryResponseModel, {
    description: 'Paginated wallet ledger history returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listOwnWalletTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    return this.walletsService.listOwnWalletTransactions(actor, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me/fundings')
  @ApiOperation({
    summary: 'List own wallet funding transactions (Customer / Agent)',
    description:
      'Returns paginated simulated card and agent cash funding records for the caller wallet (`FR-03`, `FR-04`, `UC-03`).',
  })
  @ApiPaginatedResponse(WalletFundingResponseModel, {
    description: 'Paginated wallet funding history returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listOwnFundingTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListWalletFundingsQueryDto,
  ): Promise<PaginatedResult<WalletFundingResponseDto>> {
    return this.walletsService.listOwnFundingTransactions(actor, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post('me/top-ups/card')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Top up own wallet via simulated card (Customer / Agent)',
    description:
      'Processes an idempotent simulated credit/debit card top-up between `5.00` and `10,000.00 EGP` (`FR-04`, `FR-05`, `US-06`, `UC-03`, `AMB-03`, `ASM-04`). Posts balanced double-entry journal (`Debit External Card Clearing`, `Credit Wallet Available`), writes an audit record, and enqueues customer notification. Remains accessible during `VELOCITY_BLOCKED` (`BR-FRD-01`).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique client-generated key ensuring retries never credit twice',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @ApiSuccessResponse(WalletFundingResultResponseModel, {
    status: 200,
    description: 'Simulated card top-up completed (or idempotent replay returned)',
  })
  @ApiStandardErrorResponses([400, 401, 403, 409, 422])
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
  @ApiOperation({
    summary: 'Execute agent cash deposit top-up for customer (Agent)',
    description:
      'Transfers `5.00`–`10,000.00 EGP` atomically from the authenticated `AGENT` wallet to the customer wallet via closed-loop double-entry ledger (`FR-04`, `FR-05`, `US-07`, `UC-03`, `ASM-05`, `DEC-08`). Enforces `Idempotency-Key`, deadlock-free wallet locking, and audit/notification dispatch.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique client-generated idempotency key for this cash deposit',
    example: '660e8400-e29b-41d4-a716-446655440001',
  })
  @ApiSuccessResponse(WalletFundingResultResponseModel, {
    status: 200,
    description: 'Agent cash top-up completed (or idempotent replay returned)',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409, 422])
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
  @ApiOperation({
    summary: 'Get agent wallet liquidity and commission summary (Agent)',
    description:
      'Returns the authenticated `AGENT` wallet balances plus aggregate counts and totals for funded customer cash top-ups and earned 40% service-fee commissions (`FR-03`, `FR-04`, `FR-17`, `UC-02`, `UC-03`, `APR-06`, `DEC-08`).',
  })
  @ApiSuccessResponse(AgentWalletSummaryResponseModel, {
    status: 200,
    description: 'Agent wallet summary returned',
  })
  @ApiStandardErrorResponses([401, 403, 404])
  getAgentWalletSummary(
    @CurrentUser() agent: AuthenticatedUser,
  ): Promise<AgentWalletSummaryDto> {
    return this.walletsService.getAgentWalletSummary(agent);
  }

  @Roles(UserRole.AGENT)
  @Get('agent/commissions')
  @ApiOperation({
    summary: 'List agent earned commission ledger entries (Agent)',
    description:
      'Returns paginated ledger entries for 40% service-fee commissions credited to the authenticated `AGENT` wallet (`FR-17`, `BR-FEE-05`, `UC-02`).',
  })
  @ApiPaginatedResponse(WalletLedgerEntryResponseModel, {
    description: 'Paginated agent commission ledger entries returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listAgentCommissions(
    @CurrentUser() agent: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    return this.walletsService.listAgentCommissions(agent, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  @ApiOperation({
    summary: 'Get wallet details by ID',
    description:
      'Returns wallet metadata and ledger-derived balances by BigInt wallet ID (`FR-03`, `UC-12`, `NFR-SEC-01`). Accessible to the wallet owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Wallet ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '201',
  })
  @ApiSuccessResponse(WalletDetailsResponseModel, {
    status: 200,
    description: 'Wallet details returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getWalletById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<WalletDetailsDto> {
    return this.walletsService.getWalletByIdForRequester(id, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id/transactions')
  @ApiOperation({
    summary: 'List wallet ledger transactions by wallet ID',
    description:
      'Returns paginated ledger entries for a wallet by BigInt ID (`FR-03`, `FR-05`, `UC-12`). Accessible to the wallet owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Wallet ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '201',
  })
  @ApiPaginatedResponse(WalletLedgerEntryResponseModel, {
    description: 'Paginated wallet ledger entries returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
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
