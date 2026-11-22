import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUrl,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Only user-editable profile fields; stats are server-controlled. */
export class UpdateUserDataDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 32)
  displayName?: string;

  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, value) => value !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  avatar?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(280)
  bio?: string;
}
