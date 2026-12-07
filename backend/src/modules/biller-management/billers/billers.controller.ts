import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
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
import { BillersService } from './billers.service.js';
import {
  ListBillersQueryDto,
  UpdateBillerDto,
  UpdateBillerServiceSchemasDto,
  UpdateBillerStatusDto,
  type BillerAdminResponseDto,
  type BillerCatalogResponseDto,
  type BillerServiceSchemaResponseDto,
} from './dto/biller-management.dto.js';
import { CreateBillerDto } from './dto/create-biller.dto.js';

/**
 * Biller Management, Catalog & Service Schemas HTTP controller
 * (FR-06, FR-07, US-08, US-09, US-10, UC-10).
 *
 * Mounted under `/api/v1/billers`.
 * Protected by global `BearerAuthGuard` and `RolesGuard`.
 */
@Controller('billers')
export class BillersController {
  constructor(private readonly billersService: BillersService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  listBillers(
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: ListBillersQueryDto,
  ): Promise<
    PaginatedResult<BillerCatalogResponseDto | BillerAdminResponseDto>
  > {
    return this.billersService.listBillersForRequester(requester, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('code/:code')
  getBillerByCode(
    @Param('code') code: string,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    return this.billersService.getBillerByCodeForRequester(code, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  getBillerById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    return this.billersService.getBillerByIdForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  createBiller(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateBillerDto,
    @Req() request: RequestWithUser,
  ): Promise<BillerAdminResponseDto> {
    return this.billersService.createBiller(
      dto,
      actor.userId,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id')
  updateBiller(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateBillerDto,
    @Req() request: RequestWithUser,
  ): Promise<BillerAdminResponseDto> {
    return this.billersService.updateBiller(
      id,
      dto,
      actor.userId,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/status')
  updateBillerStatus(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateBillerStatusDto,
    @Req() request: RequestWithUser,
  ): Promise<BillerAdminResponseDto> {
    return this.billersService.updateBillerStatus(
      id,
      dto.status,
      actor.userId,
      dto.rationale,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id/schemas')
  listServiceSchemas(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<readonly BillerServiceSchemaResponseDto[]> {
    return this.billersService.listServiceSchemasForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Put(':id/schemas')
  replaceServiceSchemas(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateBillerServiceSchemasDto,
    @Req() request: RequestWithUser,
  ): Promise<BillerAdminResponseDto> {
    return this.billersService.replaceServiceSchemas(
      id,
      dto,
      actor.userId,
      request.ip ?? null,
    );
  }
}
