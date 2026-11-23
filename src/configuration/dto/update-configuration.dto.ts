import { IsEnum, IsIn, IsOptional } from 'class-validator';
import {
  MODE,
  THEME,
  TIME_SUBMODES,
  WORD_SUBMODES,
} from '../../shared/types/types.config';

/** Partial update of the user's practice defaults; omitted fields are kept. */
export class UpdateConfigurationDto {
  @IsOptional()
  @IsEnum(THEME)
  theme?: THEME;

  @IsOptional()
  @IsIn(WORD_SUBMODES)
  words?: number;

  @IsOptional()
  @IsIn(TIME_SUBMODES)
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
