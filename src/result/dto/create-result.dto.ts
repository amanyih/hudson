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
import { LANGUAGES, MODE, SUBMODE } from '../../shared/types/types.config';

/** One point per second; tests are at most 10 minutes. */
const MAX_SECONDS = 600;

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
  @IsOptional()
  @IsUUID()
  attemptId?: string;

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

  @IsEnum(SUBMODE)
  submode: SUBMODE;

  @IsBoolean()
  punctuation: boolean;

  @IsBoolean()
  numbers: boolean;

  @IsString()
  @IsIn(LANGUAGES)
  testLanguage: string;

  @IsArray()
  @ArrayMaxSize(5000)
  @IsNumber({}, { each: true })
  keySpacing: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsNumber({}, { each: true })
  keyDuration: number[] = [];

  /** Milliseconds; at most 10 minutes. */
  @IsNumber()
  @Min(1)
  @Max(10 * 60 * 1000)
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

  @IsOptional()
  @ValidateNested()
  @Type(() => CharStatsDto)
  charStats?: CharStatsDto;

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
