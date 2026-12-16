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
import {
  BillerAdminResponseModel,
  BillerCatalogResponseModel,
  BillerServiceSchemaResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Billers')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('billers')
export class BillersController {
  constructor(private readonly billersService: BillersService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List utility billers',
    description:
      'Returns paginated billers with their service input schemas (`FR-06`, `FR-07`, `US-10`, `UC-10`). Non-admin roles receive active catalog views without `endpointConfig` and receive `403` if querying `DISABLED` billers; `ADMIN` receives sanitized `endpointConfig`.',
  })
  @ApiPaginatedResponse(BillerCatalogResponseModel, {
    description: 'Paginated list of billers returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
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
  @ApiOperation({
    summary: 'Get biller by unique code',
    description:
      'Retrieves a utility biller and its service schemas by immutable code (e.g., `ELECTROCO`, `AQUACO`, `TOPUPNET`, `NETCO`) (`FR-07`, `US-10`). Non-admin callers receive `422 BILLER_DISABLED` if the biller is disabled.',
  })
  @ApiParam({
    name: 'code',
    description: 'Unique biller code',
    example: 'ELECTROCO',
  })
  @ApiSuccessResponse(BillerCatalogResponseModel, {
    status: 200,
    description: 'Biller details returned',
  })
  @ApiStandardErrorResponses([401, 404, 422])
  getBillerByCode(
    @Param('code') code: string,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    return this.billersService.getBillerByCodeForRequester(code, requester);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  @ApiOperation({
    summary: 'Get biller by ID',
    description:
      'Retrieves a utility biller by BigInt ID (`FR-06`, `FR-07`, `US-10`). Non-admin callers receive `422 BILLER_DISABLED` for disabled billers.',
  })
  @ApiParam({
    name: 'id',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(BillerCatalogResponseModel, {
    status: 200,
    description: 'Biller details returned',
  })
  @ApiStandardErrorResponses([400, 401, 404, 422])
  getBillerById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    return this.billersService.getBillerByIdForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a utility biller (Admin)',
    description:
      'Creates a new utility biller profile with protocol endpoint configuration and required input schemas (`FR-06`, `US-08`, `UC-10`, `FR-25`). Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(BillerAdminResponseModel, {
    status: 201,
    description: 'Utility biller created',
  })
  @ApiStandardErrorResponses([400, 401, 403, 409])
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
  @ApiOperation({
    summary: 'Update utility biller configuration (Admin)',
    description:
      'Updates mutable biller fields (`name`, `category`, `protocol`, `endpointConfig`) with audit logging (`FR-06`, `US-08`, `UC-10`, `FR-25`). Immutable `code` cannot be modified. Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(BillerAdminResponseModel, {
    status: 200,
    description: 'Utility biller updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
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
  @ApiOperation({
    summary: 'Activate or disable a utility biller (Admin)',
    description:
      'Transitions a biller between `ACTIVE` and `DISABLED` with audit rationale (`FR-06`, `US-09`, `UC-10`, `FR-25`). Disabled billers immediately reject incoming inquiry and payment requests. Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(BillerAdminResponseModel, {
    status: 200,
    description: 'Biller status updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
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
  @ApiOperation({
    summary: 'List required input schemas for a biller',
    description:
      'Returns the input field definitions and validation regexes required when querying or paying a biller (`FR-07`, `US-10`, `UC-10`).',
  })
  @ApiParam({
    name: 'id',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(BillerServiceSchemaResponseModel, {
    status: 200,
    isArray: true,
    description: 'Biller service input schemas returned',
  })
  @ApiStandardErrorResponses([400, 401, 404, 422])
  listServiceSchemas(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<readonly BillerServiceSchemaResponseDto[]> {
    return this.billersService.listServiceSchemasForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Put(':id/schemas')
  @ApiOperation({
    summary: 'Replace biller service input schemas (Admin)',
    description:
      'Atomically replaces all service input field definitions for a biller and writes an immutable audit log entry (`FR-06`, `FR-07`, `UC-10`, `FR-25`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(BillerAdminResponseModel, {
    status: 200,
    description: 'Biller service schemas replaced',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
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
