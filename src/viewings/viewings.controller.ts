import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import {
  BookViewingDto,
  CancelViewingDto,
  ViewingsQueryDto,
} from './dto/viewing.dto.js';
import { ViewingsService } from './viewings.service.js';

@ApiTags('Viewings')
@ApiBearerAuth()
@Controller()
export class ViewingsController {
  constructor(private readonly viewings: ViewingsService) {}

  @Roles(Role.CONSUMER)
  @Post('properties/:id/viewings')
  book(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) propertyId: number,
    @Body() dto: BookViewingDto,
  ) {
    return this.viewings.book(user, propertyId, dto);
  }

  @Roles(Role.CONSUMER)
  @Get('viewings/mine')
  mine(@CurrentUser() user: PublicUser, @Query() query: ViewingsQueryDto) {
    return this.viewings.mine(user.id, query);
  }

  @Roles(Role.PROFESSIONAL)
  @Get('viewings/received')
  received(@CurrentUser() user: PublicUser, @Query() query: ViewingsQueryDto) {
    return this.viewings.received(user.id, query);
  }

  @Roles(Role.PROFESSIONAL)
  @Post('viewings/:id/confirm')
  @HttpCode(200)
  confirm(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.viewings.confirm(user.id, id);
  }

  @Roles(Role.PROFESSIONAL)
  @Post('viewings/:id/decline')
  @HttpCode(200)
  decline(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelViewingDto,
  ) {
    return this.viewings.decline(user.id, id, dto.reason);
  }

  @Roles(Role.PROFESSIONAL)
  @Post('viewings/:id/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.viewings.complete(user.id, id);
  }

  @Roles(Role.PROFESSIONAL)
  @Post('viewings/:id/no-show')
  @HttpCode(200)
  noShow(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.viewings.noShow(user.id, id);
  }

  // Consumer or professional; the service checks which one and applies
  // the cancellation policy
  @Roles(Role.CONSUMER, Role.PROFESSIONAL)
  @Post('viewings/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelViewingDto,
  ) {
    return this.viewings.cancel(user, id, dto.reason);
  }
}
