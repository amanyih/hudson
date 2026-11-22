import { Transform } from 'class-transformer';
import {
  IsInt,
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
}

export class RaceMessageDto extends RaceRefDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 500)
  content: string;
}
