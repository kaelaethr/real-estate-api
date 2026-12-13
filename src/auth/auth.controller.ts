import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../common/rate-limits.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import type { PublicUser } from '../users/public-user.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';

// Routes only; the rules live in AuthService
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // POST /api/auth/register -> 201 with the new user (no password hash)
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  // POST /api/auth/verify-email -> 200 once the 6-digit code matches
  @Public()
  @Post('verify-email')
  @Throttle(RATE_LIMITS.verifyEmail)
  @HttpCode(HttpStatus.OK) // nothing is created, so 200 rather than 201
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto);
  }

  // POST /api/auth/resend-otp -> always 200 with the same message
  @Public()
  @Post('resend-otp')
  @Throttle(RATE_LIMITS.resendOtp)
  @HttpCode(HttpStatus.OK)
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.auth.resendOtp(dto);
  }

  // POST /api/auth/login -> 200 with a Bearer token and the user
  @Public()
  @Post('login')
  @Throttle(RATE_LIMITS.login)
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  // GET /api/auth/me -> the logged-in user (needs a token: not @Public)
  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: PublicUser) {
    return user;
  }
}
