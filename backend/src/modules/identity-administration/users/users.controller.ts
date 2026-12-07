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
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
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
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  registerCustomer(
    @Body() dto: RegisterCustomerDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.registerCustomer(dto, request.ip ?? null);
  }

  @Get('me')
  getOwnProfile(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getProfileById(user.userId);
  }

  @Patch('me')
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

  @Roles(UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  listUsers(
    @Query() query: ListUsersQueryDto,
  ): Promise<PaginatedResult<UserProfileDto>> {
    return this.usersService.listUsers(query);
  }

  @Roles(UserRole.ADMIN)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  createUserByAdmin(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserByAdminDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.createUserByAdmin(dto, actor, request.ip ?? null);
  }

  @Get(':id')
  getUserById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getUserByIdForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/role')
  updateUserRole(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateUserRoleDto,
    @Req() request: RequestWithUser,
  ): Promise<UserProfileDto> {
    return this.usersService.updateUserRole(id, dto, actor, request.ip ?? null);
  }

  @Roles(UserRole.SUPPORT, UserRole.ADMIN)
  @Patch(':id/block')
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

  @Roles(UserRole.ADMIN)
  @Delete(':id')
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
