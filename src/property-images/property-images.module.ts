import { Module } from '@nestjs/common';
import { PropertiesModule } from '../properties/properties.module.js';
import { PropertyImagesController } from './property-images.controller.js';
import { PropertyImagesService } from './property-images.service.js';

@Module({
  imports: [PropertiesModule],
  controllers: [PropertyImagesController],
  providers: [PropertyImagesService],
})
export class PropertyImagesModule {}
