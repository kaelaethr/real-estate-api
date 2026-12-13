import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import { AdminService } from './admin.service.js';
import {
  AccountStatusDto,
  IssueStrikeDto,
  ListingsQueryDto,
  ProfessionalsQueryDto,
  ReasonDto,
  ReviewDto,
  StrikesQueryDto,
  UsersQueryDto,
} from './dto/admin.dto.js';

// Admin-only. An admin's access token exists only after the 2FA step.
@ApiTags('Admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  // ---------- Professionals and documents ----------

  @Get('professionals')
  professionals(@Query() query: ProfessionalsQueryDto) {
    return this.admin.professionals(query);
  }

  @Get('professionals/:id')
  professional(@Param('id', ParseIntPipe) id: number) {
    return this.admin.professional(id);
  }

  @Patch('professionals/:id/verification')
  reviewProfessional(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReviewDto,
  ) {
    return this.admin.reviewProfessional(id, dto);
  }

  @Get('documents/:id/file')
  documentFile(@Param('id', ParseIntPipe) id: number) {
    return this.admin.documentFile(id);
  }

  @Patch('documents/:id')
  reviewDocument(
    @CurrentUser() admin: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReviewDto,
  ) {
    return this.admin.reviewDocument(admin.id, id, dto);
  }

  // ---------- Listings ----------

  @Get('properties')
  listings(@Query() query: ListingsQueryDto) {
    return this.admin.listings(query);
  }

  @Post('properties/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseIntPipe) id: number) {
    return this.admin.approveListing(id);
  }

  @Post('properties/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseIntPipe) id: number, @Body() dto: ReasonDto) {
    return this.admin.rejectListing(id, dto.reason);
  }

  // ---------- Accounts ----------

  @Get('users')
  users(@Query() query: UsersQueryDto) {
    return this.admin.users(query);
  }

  @Patch('users/:id/status')
  setAccountStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountStatusDto,
  ) {
    return this.admin.setAccountStatus(id, dto);
  }

  // ---------- Strikes ----------

  @Get('strikes')
  strikes(@Query() query: StrikesQueryDto) {
    return this.admin.strikeList(query);
  }

  @Post('strikes')
  issueStrike(@CurrentUser() admin: PublicUser, @Body() dto: IssueStrikeDto) {
    return this.admin.issueStrike(admin.id, dto);
  }

  @Post('strikes/:id/waive')
  @HttpCode(200)
  waiveStrike(
    @CurrentUser() admin: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.admin.waiveStrike(admin.id, id, dto.reason);
  }
}
