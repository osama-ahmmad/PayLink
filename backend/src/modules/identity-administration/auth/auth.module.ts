import { Module } from '@nestjs/common';
import { TOKEN_VERIFIER } from '../../../common/interfaces/token-verifier.interface.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    {
      provide: TOKEN_VERIFIER,
      useExisting: AuthService,
    },
  ],
  exports: [AuthService, TOKEN_VERIFIER],
})
export class AuthModule {}
