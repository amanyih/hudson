import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import { LANGUAGES } from '../../shared/types/types.config';
import { RACE_WORDS_RANGE } from '../../shared/validators/submode';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Everything has a sensible default, so `{}` creates a race. */
export class CreateRaceDto {
  /** Generated ("Neon Grand Prix") when omitted. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description?: string;

  /** Number of words in the race text (any length in range). */
  @IsOptional()
  @IsInt()
  @Min(RACE_WORDS_RANGE.min)
  @Max(RACE_WORDS_RANGE.max)
  subMode: number = 25;

  @IsOptional()
  @IsIn(LANGUAGES)
  language: string = 'english';

  @IsOptional()
  @IsBoolean()
  hasNumbers: boolean = false;

  @IsOptional()
  @IsBoolean()
  hasPunctuation: boolean = false;

  @IsOptional()
  @IsBoolean()
  isPublic: boolean = true;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  invitedUsers: string[] = [];
}

/** Lobby settings the host can change before the start. */
export class UpdateRaceDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(RACE_WORDS_RANGE.min)
  @Max(RACE_WORDS_RANGE.max)
  subMode?: number;

  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string;

  @IsOptional()
  @IsBoolean()
  hasNumbers?: boolean;

  @IsOptional()
  @IsBoolean()
  hasPunctuation?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}

export class InviteDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  userIds: string[];
}
