import { Module } from '@nestjs/common';
import { ViewingsModule } from '../viewings/viewings.module.js';
import { PropertiesController } from './properties.controller.js';
import { PropertiesService } from './properties.service.js';

@Module({
  imports: [ViewingsModule], // closing a listing handles its viewings
  controllers: [PropertiesController],
  providers: [PropertiesService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
