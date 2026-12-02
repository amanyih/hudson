import {
  ArrayMaxSize,
  IsIn,
  IsNumber,
  IsBoolean,
  IsArray,
  Min,
  Max,
  IsEnum,
  IsString,
  IsOptional,
  IsUUID,
  IsInt,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  LANGUAGES,
  MODE,
  PRACTICE_KINDS,
  PracticeKind,
} from '../../shared/types/types.config';
import { IsStatMap, StatMap } from '../../shared/validators/stat-map';
import { IsSubmodeForMode } from '../../shared/validators/submode';

/** One point per second; tests are at most an hour. */
const MAX_SECONDS = 3660;

export class CharStatsDto {
  @IsInt()
  @Min(0)
  correct: number;

  @IsInt()
  @Min(0)
  incorrect: number;

  @IsInt()
  @Min(0)
  corrected: number;

  @IsInt()
  @Min(0)
  keystrokes: number;
}

export class CreateResultDto {
  /** Saved to be shared (the only way a guest can save a result). */
  @IsOptional()
  @IsBoolean()
  shared?: boolean;

  /** Per-key counts for this test (feeds Smart practice). */
  @IsOptional()
  @IsStatMap(200, 1)
  keyStats?: StatMap;

  /** Per-letter-pair counts for this test. */
  @IsOptional()
  @IsStatMap(600, 2)
  bigramStats?: StatMap;

  @IsOptional()
  @IsUUID()
  attemptId?: string;

  /** kind = daily: which day's challenge this run was. */
  @IsOptional()
  @IsUUID()
  dailyId?: string;

  // Anything faster than this is not human typing.
  @IsNumber()
  @Min(0)
  @Max(350)
  wpm: number;

  @IsNumber()
  @Min(0)
  @Max(400)
  rawWpm: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  accuracy: number;

  @IsNumber()
  @Min(0)
  charactersTotal: number;

  @IsEnum(MODE)
  mode: MODE;

  /** Seconds (TIME) or words (WORDS); any length in range. */
  @IsSubmodeForMode()
  submode: number;

  @IsBoolean()
  punctuation: boolean;

  @IsBoolean()
  numbers: boolean;

  @IsString()
  @IsIn(LANGUAGES)
  testLanguage: string;

  @IsOptional()
  @IsIn(PRACTICE_KINDS)
  kind?: PracticeKind = 'free';

  @IsArray()
  @ArrayMaxSize(20000)
  @IsNumber({}, { each: true })
  keySpacing: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsNumber({}, { each: true })
  keyDuration: number[] = [];

  /** Milliseconds; up to an hour (plus a little slack). */
  @IsNumber()
  @Min(1)
  @Max(61 * 60 * 1000)
  duration: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  consistency: number = 0;

  /** Fastest single word; short words can legitimately spike. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  burst: number = 0;

  /** Required: the server checks the speeds against these counts. */
  @ValidateNested()
  @Type(() => CharStatsDto)
  charStats: CharStatsDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SECONDS)
  @IsNumber({}, { each: true })
  wpmSeries: number[] = [];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SECONDS)
  @IsNumber({}, { each: true })
  rawSeries: number[] = [];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SECONDS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  errorSeries: number[] = [];
}
