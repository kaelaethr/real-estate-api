import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import {
  CreatePropertyTypeDto,
  UpdatePropertyTypeDto,
} from './dto/property-type.dto.js';
import { LookupsService } from './lookups.service.js';

// The instructor's three lookup tables. Everyone can read them; admins can
// create, edit and deactivate property types (decision 8). Listing types and
// statuses are read-only, because the app's rules depend on their codes.
@ApiTags('Lookups')
@Controller()
export class LookupsController {
  constructor(private readonly lookups: LookupsService) {}

  @Public()
  @Get('property-types')
  propertyTypes() {
    return this.lookups.propertyTypes();
  }

  @Public()
  @Get('listing-types')
  listingTypes() {
    return this.lookups.listingTypes();
  }

  @Public()
  @Get('listing-statuses')
  listingStatuses() {
    return this.lookups.listingStatuses();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post('property-types')
  createPropertyType(@Body() dto: CreatePropertyTypeDto) {
    return this.lookups.createPropertyType(dto);
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Patch('property-types/:id')
  updatePropertyType(
    @Param('id', IdPipe) id: number,
    @Body() dto: UpdatePropertyTypeDto,
  ) {
    return this.lookups.updatePropertyType(id, dto);
  }
}
