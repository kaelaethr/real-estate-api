import { Controller, Get, Param } from '@nestjs/common';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { LocationsService } from './locations.service.js';

// PSGC reference data (Caraga), read-only and public, for picking a
// listing's barangay step by step: province → city → barangay
@ApiTags('Locations')
@Public()
@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get('provinces')
  provinces() {
    return this.locations.provinces();
  }

  @Get('provinces/:id/cities')
  cities(@Param('id', IdPipe) provinceId: number) {
    return this.locations.cities(provinceId);
  }

  @Get('cities/:id/barangays')
  barangays(@Param('id', IdPipe) cityId: number) {
    return this.locations.barangays(cityId);
  }
}
