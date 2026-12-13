import {
  Body,
  Controller,
  Delete,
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
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../common/dto/pagination.dto.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import {
  ClosePropertyDto,
  CreatePropertyDto,
  SearchPropertiesDto,
  UpdatePropertyDto,
} from './dto/property.dto.js';
import { PropertiesService } from './properties.service.js';

@ApiTags('Properties')
@Controller('properties')
export class PropertiesController {
  constructor(private readonly properties: PropertiesService) {}

  // Public search: only ACTIVE listings, with filters and pagination
  @Public()
  @Get()
  search(@Query() query: SearchPropertiesDto) {
    return this.properties.search(query);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Get('mine')
  mine(@CurrentUser() user: PublicUser, @Query() query: PaginationQueryDto) {
    return this.properties.mine(user.id, query);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Get('mine/:id')
  findMine(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.properties.findMine(user.id, id);
  }

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.properties.findPublic(id);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Post()
  create(@CurrentUser() user: PublicUser, @Body() dto: CreatePropertyDto) {
    return this.properties.create(user.id, dto);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Patch(':id')
  update(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePropertyDto,
  ) {
    return this.properties.update(user.id, id, dto);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.properties.remove(user.id, id);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.properties.submit(user.id, id);
  }

  @ApiBearerAuth()
  @Roles(Role.PROFESSIONAL)
  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ClosePropertyDto,
  ) {
    return this.properties.close(user.id, id, dto);
  }
}
