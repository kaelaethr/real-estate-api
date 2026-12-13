import {
  type ArgumentMetadata,
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { applyDecorators } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';

// Ids are Postgres INTEGER columns: 1 to 2,147,483,647. A bigger number
// would reach the database and fail there (a 500), so it's a 400 here.
export const MAX_ID = 2_147_483_647;

// For route params: @Param('id', IdPipe) id: number
@Injectable()
export class IdPipe implements PipeTransform<string, number> {
  transform(value: string, metadata: ArgumentMetadata): number {
    const id = /^\d{1,10}$/.test(value) ? Number(value) : NaN;
    if (!(id >= 1 && id <= MAX_ID))
      throw new BadRequestException(
        `${metadata.data ?? 'id'} must be a whole number from 1 to ${MAX_ID}.`,
      );
    return id;
  }
}

// For DTO fields that hold an id (add @Type(() => Number) in query DTOs)
export const IsId = () => applyDecorators(IsInt(), Min(1), Max(MAX_ID));
