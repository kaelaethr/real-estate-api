import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import {
  CreateInquiryDto,
  InquiriesQueryDto,
  InquiryStatusDto,
} from './dto/inquiry.dto.js';
import { InquiriesService } from './inquiries.service.js';

@ApiTags('Inquiries')
@ApiBearerAuth()
@Controller()
export class InquiriesController {
  constructor(private readonly inquiries: InquiriesService) {}

  @Roles(Role.CONSUMER)
  @Post('properties/:id/inquiries')
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', IdPipe) propertyId: number,
    @Body() dto: CreateInquiryDto,
  ) {
    return this.inquiries.create(user.id, propertyId, dto.message);
  }

  @Roles(Role.CONSUMER)
  @Get('inquiries/mine')
  mine(@CurrentUser() user: PublicUser, @Query() query: InquiriesQueryDto) {
    return this.inquiries.mine(user.id, query);
  }

  @Roles(Role.PROFESSIONAL)
  @Get('inquiries/received')
  received(@CurrentUser() user: PublicUser, @Query() query: InquiriesQueryDto) {
    return this.inquiries.received(user.id, query);
  }

  @Roles(Role.PROFESSIONAL)
  @Patch('inquiries/:id/status')
  setStatus(
    @CurrentUser() user: PublicUser,
    @Param('id', IdPipe) id: number,
    @Body() dto: InquiryStatusDto,
  ) {
    return this.inquiries.setStatus(user.id, id, dto);
  }
}
