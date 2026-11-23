import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import {
  LANGUAGES,
  MODE,
  PRACTICE_KINDS,
} from '../../shared/types/types.config';

export const RANGES = ['7d', '30d', '90d', '365d', 'all'] as const;
export type Range = (typeof RANGES)[number];

/** `ranked` = the kinds that count for bests (typing test + adaptive). */
const KIND_FILTERS = [...PRACTICE_KINDS, 'ranked'] as const;

class Filters {
  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string;

  @IsOptional()
  @IsIn(KIND_FILTERS)
  kind?: (typeof KIND_FILTERS)[number];

  /** Minutes to add to UTC for the viewer's local time (−840…840). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-840)
  @Max(840)
  tz: number = 0;
}

export class DashboardQueryDto extends Filters {
  @IsOptional()
  @IsIn(RANGES)
  range: Range = '30d';

  /** Language for the keyboard section (defaults to the most used one). */
  @IsOptional()
  @IsIn(LANGUAGES)
  keysLanguage?: string;
}

export const HISTORY_SORTS = ['date', 'wpm', 'accuracy', 'duration'] as const;

export class HistoryQueryDto extends Filters {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page: number = 0;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 25;

  @IsOptional()
  @IsIn([MODE.TIME, MODE.WORDS])
  mode?: MODE;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3600)
  submode?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(HISTORY_SORTS)
  sort: (typeof HISTORY_SORTS)[number] = 'date';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}

export class RaceHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page: number = 0;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 25;
}
