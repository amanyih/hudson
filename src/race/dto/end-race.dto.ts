import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsUUID,
  IsString,
} from 'class-validator';

export class EndRaceDto {
  @IsUUID()
  raceId: string;

  @IsOptional()
  @IsNumber()
  completionTime?: number;

  @IsNotEmpty()
  @IsNumber()
  wordsTyped: number;

  @IsOptional()
  @IsNumber()
  accuracy?: number;

  @IsNotEmpty()
  @IsString()
  typedText: string;
}
