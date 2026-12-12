import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { RateLimitGuard } from '../common/guards/rate-limit.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { DEFAULT_LIMIT } from '../common/rate-limits.js';
import { MailModule } from '../mail/mail.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JWT_ALGORITHM } from './jwt-payload.js';
import { OtpService } from './otp.service.js';
import { TwoFactorController } from './two-factor.controller.js';
import { TwoFactorService } from './two-factor.service.js';

@Module({
  imports: [
    MailModule,
    // Read when the app starts (after validateEnv), not when this file loads
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: process.env.JWT_SECRET,
        signOptions: {
          algorithm: JWT_ALGORITHM,
          expiresIn: (process.env.JWT_EXPIRES_IN ??
            '24h') as JwtSignOptions['expiresIn'],
        },
      }),
    }),
    // Counts are kept in memory: enough for one server instance on Render
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ...DEFAULT_LIMIT }],
      errorMessage: 'Too many requests. Please wait a minute and try again.',
    }),
  ],
  controllers: [AuthController, TwoFactorController],
  providers: [
    AuthService,
    OtpService,
    TwoFactorService,
    RateLimitGuard,
    // Global guards run in this order on every route in the app:
    // 1. "too many requests?" (429), first, so even failed logins count
    // 2. "who are you?" (401)
    // 3. "are you allowed?" (403)
    // RateLimitGuard is registered through useExisting so tests can swap it out.
    { provide: APP_GUARD, useExisting: RateLimitGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AuthModule {}
