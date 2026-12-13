import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const fields = { id: true, psgcCode: true, name: true } as const;

@Injectable()
export class LocationsService {
  constructor(private readonly prisma: PrismaService) {}

  provinces() {
    return this.prisma.province.findMany({
      orderBy: { name: 'asc' },
      select: fields,
    });
  }

  cities(provinceId: number) {
    return this.prisma.cityMunicipality.findMany({
      where: { provinceId },
      orderBy: { name: 'asc' },
      select: fields,
    });
  }

  barangays(cityMunicipalityId: number) {
    return this.prisma.barangay.findMany({
      where: { cityMunicipalityId },
      orderBy: { name: 'asc' },
      select: fields,
    });
  }
}
