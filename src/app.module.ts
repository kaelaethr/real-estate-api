import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { LookupsModule } from './lookups/lookups.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PropertiesModule } from './properties/properties.module.js';
import { PropertyImagesModule } from './property-images/property-images.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    AuthModule,
    LookupsModule,
    LocationsModule,
    PropertiesModule,
    PropertyImagesModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
