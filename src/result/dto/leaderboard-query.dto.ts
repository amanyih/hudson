import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { LANGUAGES, MODE } from '../../shared/types/types.config';

/**
 * Query flags arrive as strings. Read the raw value (`obj[key]`): the global
 * implicit conversion has already turned any non-empty string, "false"
 * included, into `true` by the time `value` gets here.
 */
const toBoolean = ({
  obj,
  key,
}: {
  obj: Record<string, unknown>;
  key: string;
}) => {
  const raw = obj[key];
  return raw === 'true' || raw === true
    ? true
    : raw === 'false' || raw === false
      ? false
      : raw;
};

export const LEADERBOARD_PERIODS = ['all', 'month', 'week'] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

export class LeaderboardQueryDto {
  @IsEnum(MODE)
  mode: MODE = MODE.TIME;

  @IsInt()
  @Min(1)
  @Max(3600)
  submode: number = 30;

  @IsIn(LANGUAGES)
  language: string = 'english';

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  punctuation?: boolean;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  numbers?: boolean;

  /** All time, or only results from this UTC calendar month or week (from Monday). */
  @IsOptional()
  @IsIn(LEADERBOARD_PERIODS)
  period: LeaderboardPeriod = 'all';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}
