import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../common/dto/pagination.dto.js';
import { ReasonDto } from '../common/dto/reason.dto.js';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import { StrikesService } from './strikes.service.js';

@ApiTags('Strikes')
@ApiBearerAuth()
@Roles(Role.CONSUMER, Role.PROFESSIONAL)
@Controller('strikes')
export class StrikesController {
  constructor(private readonly strikes: StrikesService) {}

  // The user's own strikes and their standing (points, warning, ban dates)
  @Get('mine')
  mine(@CurrentUser() user: PublicUser, @Query() query: PaginationQueryDto) {
    return this.strikes.mine(user.id, query);
  }

  // Decision 6: dispute a no-show with a reason; an admin then decides
  @Post(':id/dispute')
  @HttpCode(200)
  dispute(
    @CurrentUser() user: PublicUser,
    @Param('id', IdPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.strikes.dispute(user.id, id, dto.reason);
  }
}
