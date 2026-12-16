import {
  Body,
  Controller,
  Delete,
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
import { Public } from '../../../common/decorators/public.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { UserProfileResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  CreateUserByAdminDto,
  DeactivateUserDto,
  ListUsersQueryDto,
  RegisterCustomerDto,
  UpdateAccountBlockDto,
  UpdateOwnProfileDto,
  UpdateUserRoleDto,
  type UserProfileDto,
} from './dto/user-account.dto.js';
import { UsersService } from './users.service.js';

/**
 * Users & Admin Account Management HTTP controller
 * (FR-01, FR-21, US-01, US-29, UC-08, STK-04, APR-03, DEC-07).
 *
 * Mounted under `/api/v1/users`. Protected by global `BearerAuthGuard` and
 * `RolesGuard`; only `POST /api/v1/users/register` is `@Public()`.
 */
@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a new customer account',
    description:
      'Public customer self-registration (`FR-01`, `US-01`, `UC-08`). Creates a `CUSTOMER` account at `BASIC` verification tier (`5,000.00 EGP/day`) and initializes an EGP wallet with `AVAILABLE` and `HELD` ledger accounts at `0.00 EGP`.',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 201,
    description: 'Customer account and wallet created',
  })
  @ApiStandardErrorResponses([400, 409])
  registerCustomer(
    @Body() dto: RegisterCustomerDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.registerCustomer(dto, request.ip ?? null);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Get('me')
  @ApiOperation({
    summary: 'Get own user profile',
    description: 'Returns the authenticated caller profile (`FR-01`, `NFR-SEC-01`).',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'Own user profile returned',
  })
  @ApiStandardErrorResponses([401, 404])
  getOwnProfile(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getProfileById(user.userId);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Patch('me')
  @ApiOperation({
    summary: 'Update own non-privileged profile fields',
    description:
      'Allows an authenticated user to update `fullName` or `email` (`NFR-SEC-01`). Privileged fields (`role`, `status`, `verificationTier`, `kycStatus`) are rejected by whitelist validation.',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'Updated user profile returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 409])
  updateOwnProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOwnProfileDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.updateOwnProfile(
      user.userId,
      dto,
      request.ip ?? null,
    );
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  @ApiOperation({
    summary: 'List user accounts (Admin / Support)',
    description:
      'Returns a paginated, filterable list of PayLink accounts (`STK-03`, `STK-04`). Restricted to `ADMIN` and `SUPPORT`.',
  })
  @ApiPaginatedResponse(UserProfileResponseModel, {
    description: 'Paginated list of user profiles returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listUsers(
    @Query() query: ListUsersQueryDto,
  ): Promise<PaginatedResult<UserProfileDto>> {
    return this.usersService.listUsers(query);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Provision user or staff account (Admin)',
    description:
      'Allows `ADMIN` to create `CUSTOMER`, `AGENT`, `SUPPORT`, or `ADMIN` accounts (`STK-04`). Customer and Agent accounts automatically receive an EGP wallet and ledger accounts.',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 201,
    description: 'User account provisioned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 409])
  createUserByAdmin(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserByAdminDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.createUserByAdmin(dto, actor, request.ip ?? null);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Get(':id')
  @ApiOperation({
    summary: 'Get user profile by ID',
    description:
      'Returns a user profile by BigInt ID (`STK-03`, `STK-04`, `NFR-SEC-01`). Accessible to the account owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Target user ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '101',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'User profile returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getUserById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getUserByIdForRequester(id, requester);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.ADMIN)
  @Patch(':id/role')
  @ApiOperation({
    summary: 'Update user RBAC role (Admin)',
    description:
      'Changes an existing user RBAC role with mandatory audit rationale (`STK-04`, `FR-25`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Target user ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '101',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'User role updated and audited',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  updateUserRole(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateUserRoleDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.updateUserRole(id, dto, actor, request.ip ?? null);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Patch(':id/block')
  @ApiOperation({
    summary: 'Manually block or unblock account (Support / Admin)',
    description:
      'Sets or clears `MANUALLY_BLOCKED` status on a customer or agent account with mandatory rationale and immutable audit log (`FR-21`, `US-29`, `FR-25`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Target user ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '101',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'Account manual block status updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  setManualBlock(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateAccountBlockDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.setManualBlock(
      id,
      dto,
      actor.userId,
      actor.role,
      request.ip ?? null,
    );
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Roles(UserRole.ADMIN)
  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-deactivate user account (Admin)',
    description:
      'Marks a user account as `DEACTIVATED` (`deletedAt` populated) without hard-deleting historical financial or audit records (`APR-03`, `DEC-07`, `FR-25`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Target user ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '101',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'User account soft-deactivated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  deactivateUser(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: DeactivateUserDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.deactivateUser(
      id,
      actor,
      dto?.rationale,
      request.ip ?? null,
    );
  }
}
