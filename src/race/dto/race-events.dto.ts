import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RaceRefDto {
  @IsUUID()
  raceId: string;
}

export class RaceProgressDto extends RaceRefDto {
  /** Characters typed so far (caret position in the race text). */
  @IsInt()
  @Min(0)
  @Max(100_000)
  position: number;
}

export class RaceFinishDto extends RaceRefDto {
  /** What the racer actually typed, aligned with the race text. */
  @IsString()
  @MaxLength(20_000)
  typedText: string;

  /**
   * Wrong keystrokes made (and fixed) along the way, for accuracy. Racers must
   * correct every mistake before finishing, so the text itself is always right.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  mistakes: number = 0;

  /**
   * The racer's own time from the start to their last key (on the server's
   * clock, via the offset the client keeps). Taken only within a small window
   * below the server's measurement; see RaceService.finish.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24 * 60 * 60 * 1000)
  elapsedMs?: number;
}

export class RaceMessageDto extends RaceRefDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 500)
  content: string;
}
