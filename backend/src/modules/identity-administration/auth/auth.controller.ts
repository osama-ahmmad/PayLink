import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import {
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import {
  AuthLoginResultResponseModel,
  UserProfileResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Authenticate and issue JWT access token',
    description:
      'Public login endpoint (`ASM-07`, `AMB-06`, `NFR-SEC-01`). Validates credentials and returns a signed HS256 Bearer JWT token plus the authenticated user profile. Accounts in `VELOCITY_BLOCKED` status remain allowed to log in (`BR-FRD-01`); deactivated accounts receive `403`.',
  })
  @ApiSuccessResponse(AuthLoginResultResponseModel, {
    status: 200,
    description: 'Authentication succeeded and Bearer JWT issued',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  login(@Body() dto: LoginCredentialsDto): Promise<AuthLoginResult> {
    return this.authService.authenticate(dto);
  }

  @ApiBearerAuth(BEARER_AUTH_NAME)
  @Get('me')
  @ApiOperation({
    summary: 'Get authenticated user profile',
    description:
      'Returns the active profile for the caller identified by the Bearer JWT token (`ASM-07`, `NFR-SEC-01`). Available to any active role.',
  })
  @ApiSuccessResponse(UserProfileResponseModel, {
    status: 200,
    description: 'Authenticated user profile returned',
  })
  @ApiStandardErrorResponses([401])
  getCurrentUser(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    return this.usersService.getProfileById(user.userId);
  }
}
