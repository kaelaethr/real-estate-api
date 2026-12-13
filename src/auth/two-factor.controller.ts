import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../common/rate-limits.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { TwoFactorStep } from '../common/decorators/two-factor-step.decorator.js';
import type { PublicUser } from '../users/public-user.js';
import { AuthService } from './auth.service.js';
import { TwoFactorCodeDto } from './dto/two-factor-code.dto.js';
import { TwoFactorService } from './two-factor.service.js';

// Admin 2FA. Every route here needs the 5-minute "2fa" token from
// POST /api/auth/login, sent as "Authorization: Bearer <twoFactorToken>".
@TwoFactorStep()
@ApiTags('Auth: admin 2FA')
@ApiBearerAuth() // the 5-minute 2FA token from login
@Controller('auth/2fa')
export class TwoFactorController {
  constructor(
    private readonly twoFactor: TwoFactorService,
    private readonly auth: AuthService,
  ) {}

  // First login, step 1 -> the QR code to scan with an authenticator app
  @Post('setup')
  @HttpCode(HttpStatus.OK)
  setup(@CurrentUser() user: PublicUser) {
    return this.twoFactor.setup(user.id, user.email);
  }

  // First login, step 2 -> switches 2FA on; returns the backup codes (shown
  // only this once) and the real access token
  @Post('enable')
  @Throttle(RATE_LIMITS.twoFactorCode)
  @HttpCode(HttpStatus.OK)
  async enable(@CurrentUser() user: PublicUser, @Body() dto: TwoFactorCodeDto) {
    const backupCodes = await this.twoFactor.enable(user.id, dto.code);
    return {
      ...(await this.auth.issueAccessToken(user.id)),
      backupCodes,
      message:
        'Two-factor authentication is on. Save these backup codes somewhere safe: each works once, and they will not be shown again.',
    };
  }

  // Every later login -> a 6-digit code or a backup code gives the real token
  @Post('verify')
  @Throttle(RATE_LIMITS.twoFactorCode)
  @HttpCode(HttpStatus.OK)
  async verify(@CurrentUser() user: PublicUser, @Body() dto: TwoFactorCodeDto) {
    const result = await this.twoFactor.verify(user.id, dto.code);
    return {
      ...(await this.auth.issueAccessToken(user.id)),
      backupCodesLeft: result.backupCodesLeft,
    };
  }
}
