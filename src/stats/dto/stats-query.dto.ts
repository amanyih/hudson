import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { LANGUAGES } from '../../shared/types/types.config';
import { IsStatMap, StatMap } from '../../shared/validators/stat-map';

export class StatsQueryDto {
  @IsOptional()
  @IsIn(LANGUAGES)
  language: string = 'english';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 50;
}

/** A guest's locally collected key stats, added once after signing in. */
export class MergeStatsDto {
  @IsIn(LANGUAGES)
  language: string;

  @IsOptional()
  @IsStatMap(500, 1)
  keyStats?: StatMap;

  @IsOptional()
  @IsStatMap(3000, 2)
  bigramStats?: StatMap;
}
