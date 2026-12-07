import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { UserProfileDto } from '../users/dto/user-account.dto.js';
import { UsersService } from '../users/users.service.js';
import { AuthService, type AuthLoginResult } from './auth.service.js';
import { LoginCredentialsDto } from './dto/login.dto.js';

/**
 * Authentication HTTP controller (ASM-07, AMB-06, NFR-SEC-01).
 *
 * Mounted under `/api/v1/auth`.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginCredentialsDto): Promise<AuthLoginResult> {
    return this.authService.authenticate(dto);
  }

  @Get('me')
  getCurrentUser(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getProfileById(user.userId);
  }
}
