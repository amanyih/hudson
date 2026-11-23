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
import { LANGUAGES, MODE, SUBMODE } from '../../shared/types/types.config';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true
    ? true
    : value === 'false' || value === false
      ? false
      : value;

export class LeaderboardQueryDto {
  @IsEnum(MODE)
  mode: MODE = MODE.TIME;

  @IsInt()
  @IsEnum(SUBMODE)
  submode: SUBMODE = SUBMODE.THIRTY_SECONDS;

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

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}
