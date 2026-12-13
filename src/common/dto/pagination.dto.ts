import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const MAX_PAGE_SIZE = 100;

// ?page=1&limit=20 on every list route (limit at most 100)
export class PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit: number = 20;
}

export const pageArgs = ({ page, limit }: PaginationQueryDto) => ({
  skip: (page - 1) * limit,
  take: limit,
});

// Every list answers in the same shape, with the total for page counts
export const pageResult = <T>(
  data: T[],
  total: number,
  { page, limit }: PaginationQueryDto,
) => ({ data, total, page, limit });

// Runs one page of a list and its total count together:
//   paginate(query, (page) => prisma.x.findMany({ where, ...page }),
//            () => prisma.x.count({ where }))
export async function paginate<T>(
  query: PaginationQueryDto,
  findPage: (page: { skip: number; take: number }) => Promise<T[]>,
  count: () => Promise<number>,
) {
  const [data, total] = await Promise.all([findPage(pageArgs(query)), count()]);
  return pageResult(data, total, query);
}
