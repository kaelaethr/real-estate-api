import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { HealthModule } from './health/health.module.js';
import { InquiriesModule } from './inquiries/inquiries.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { LookupsModule } from './lookups/lookups.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProfessionalsModule } from './professionals/professionals.module.js';
import { PropertiesModule } from './properties/properties.module.js';
import { PropertyImagesModule } from './property-images/property-images.module.js';
import { StorageModule } from './storage/storage.module.js';
import { UsersModule } from './users/users.module.js';
import { ViewingsModule } from './viewings/viewings.module.js';

@Module({
  imports: [
    PrismaModule,
    HealthModule,
    StorageModule,
    AuthModule,
    LookupsModule,
    LocationsModule,
    PropertiesModule,
    PropertyImagesModule,
    ProfessionalsModule,
    AdminModule,
    UsersModule,
    FavoritesModule,
    InquiriesModule,
    ViewingsModule,
    ScheduleModule.forRoot(), // the daily maintenance job
    MaintenanceModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
