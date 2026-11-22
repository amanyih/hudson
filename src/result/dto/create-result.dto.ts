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
} from 'class-validator';
import { LANGUAGES, MODE, SUBMODE } from '../../shared/types/types.config';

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

  @IsArray()
  @ArrayMaxSize(5000)
  @IsNumber({}, { each: true })
  keyDuration: number[];

  /** Milliseconds; at most 10 minutes. */
  @IsNumber()
  @Min(1)
  @Max(10 * 60 * 1000)
  duration: number;
}
