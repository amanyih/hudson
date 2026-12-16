import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { LANGUAGES } from '../../shared/types/types.config';
import { IsStatMap, StatMap } from '../../shared/validators/stat-map';

export class ExtensionResultDto {
  /** The extension's id for the result. */
  @IsString()
  @Matches(/^[\w-]{8,64}$/)
  id: string;

  @IsDateString()
  at: string;

  @IsIn(['page', 'test'])
  source: 'page' | 'test';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  label?: string;

  @IsOptional()
  @IsIn(LANGUAGES)
  language: string = 'english';

  @IsNumber()
  @Min(0)
  @Max(400)
  wpm: number;

  @IsNumber()
  @Min(0)
  @Max(500)
  rawWpm: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  accuracy: number;

  @IsInt()
  @Min(1)
  @Max(3_600_000)
  durationMs: number;

  @IsInt()
  @Min(1)
  @Max(100_000)
  chars: number;

  @IsInt()
  @Min(0)
  @Max(100_000)
  mistakes: number;

  @IsOptional()
  @IsStatMap(200, 1)
  keyStats?: StatMap;

  @IsOptional()
  @IsStatMap(600, 2)
  bigramStats?: StatMap;
}

export class ExtensionResultsDto {
  @ValidateNested({ each: true })
  @ArrayMaxSize(50)
  @Type(() => ExtensionResultDto)
  results: ExtensionResultDto[];
}
