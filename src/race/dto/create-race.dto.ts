import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import { LANGUAGES, WORD_SUBMODES } from '../../shared/types/types.config';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRaceDto {
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  name: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description?: string;

  /** Number of words in the race text. */
  @IsIn(WORD_SUBMODES)
  subMode: number;

  @IsIn(LANGUAGES)
  language: string;

  @IsBoolean()
  hasNumbers: boolean = false;

  @IsBoolean()
  hasPunctuation: boolean = false;

  @IsBoolean()
  isPublic: boolean = true;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  invitedUsers: string[] = [];
}
