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
import { PaginationDto } from '../../shared/types/pagination.dto';
import { TEMPLATE_IDS } from '../race-templates';
import { RACE_WORDS_RANGE } from '../../shared/validators/submode';

export const WIN_RULES = [
  'SCORE',
  'FIRST_PAST_POST',
  'PRECISION',
  'SPEED',
] as const;
export type WinRuleId = (typeof WIN_RULES)[number];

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
  @IsOptional()
  @IsIn(WIN_RULES)
  winRule?: WinRuleId;

  /** FIRST_PAST_POST only: minimum accuracy to win on time. */
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(100)
  minAccuracy?: number;

  /** Applies a template's settings (null in an update = mark as custom). */
  @IsOptional()
  @IsIn(TEMPLATE_IDS)
  template?: string | null;

  /** "challenge": a fresh lobby made from a finished race, to send to someone new. */
  @IsOptional()
  @IsIn(['challenge'])
  origin?: 'challenge';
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

  @IsOptional()
  @IsIn(WIN_RULES)
  winRule?: WinRuleId;

  /** FIRST_PAST_POST only: minimum accuracy to win on time. */
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(100)
  minAccuracy?: number;

  /** Applies a template's settings (null in an update = mark as custom). */
  @IsOptional()
  @IsIn(TEMPLATE_IDS)
  template?: string | null;
}

export class InviteDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  userIds: string[];
}

/** Search and filters for the races list. */
export class RaceListQueryDto extends PaginationDto {
  /** Race name, host name or @username. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @IsIn(['open', 'live'])
  status?: 'open' | 'live';

  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string;

  /** A template id, or "custom" for races without one. */
  @IsOptional()
  @IsIn([...TEMPLATE_IDS, 'custom'])
  template?: string;

  @IsOptional()
  @IsIn(WIN_RULES)
  winRule?: WinRuleId;

  @IsOptional()
  @IsInt()
  @Min(1)
  minWords?: number;

  @IsOptional()
  @IsInt()
  @Max(1000)
  maxWords?: number;
}

/** Your name in one race (empty = back to your profile name). */
export class RaceNameDto {
  @Transform(trim)
  @IsString()
  @MaxLength(24)
  name: string;
}

/** Quick race: join the fullest open quick lobby in a language, or open one. */
export class QuickRaceDto {
  @IsOptional()
  @IsIn(LANGUAGES)
  language: string = 'english';
}
