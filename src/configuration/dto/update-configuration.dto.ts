import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { SUBMODE_RANGE } from '../../shared/validators/submode';
import { MODE, THEME } from '../../shared/types/types.config';

/** Partial update of the user's practice defaults; omitted fields are kept. */
export class UpdateConfigurationDto {
  @IsOptional()
  @IsEnum(THEME)
  theme?: THEME;

  @IsOptional()
  @IsInt()
  @Min(SUBMODE_RANGE.WORDS.min)
  @Max(SUBMODE_RANGE.WORDS.max)
  words?: number;

  @IsOptional()
  @IsInt()
  @Min(SUBMODE_RANGE.TIME.min)
  @Max(SUBMODE_RANGE.TIME.max)
  time?: number;

  @IsOptional()
  @IsEnum(MODE)
  mode?: MODE;
}

export const DEFAULT_CONFIGURATION = {
  theme: THEME.SYSTEM,
  words: 25,
  time: 30,
  mode: MODE.TIME,
};
