import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../common/dto/pagination.dto.js';
import { Role } from '../generated/prisma/client.js';
import type { PublicUser } from '../users/public-user.js';
import { FavoritesService } from './favorites.service.js';

@ApiTags('Favorites')
@ApiBearerAuth()
@Roles(Role.CONSUMER)
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  list(@CurrentUser() user: PublicUser, @Query() query: PaginationQueryDto) {
    return this.favorites.list(user.id, query);
  }

  @Post(':propertyId')
  add(
    @CurrentUser() user: PublicUser,
    @Param('propertyId', IdPipe) propertyId: number,
  ) {
    return this.favorites.add(user.id, propertyId);
  }

  @Delete(':propertyId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('propertyId', IdPipe) propertyId: number,
  ) {
    await this.favorites.remove(user.id, propertyId);
  }
}
