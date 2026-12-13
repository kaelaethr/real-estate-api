import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator.js';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  // GET /api/health: Render's health check path. Public, and not rate
  // limited: Render calls it every few seconds from the same addresses.
  @Public()
  @SkipThrottle()
  @Get()
  check() {
    return this.health.check();
  }
}
