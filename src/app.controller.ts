import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { Public } from './common/decorators/public.decorator.js';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  // GET /api: open to everyone, so it can serve as a health check
  @Public()
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
