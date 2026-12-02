import { Transform } from 'class-transformer';
import { IsString, Matches } from 'class-validator';
import {
  normalizeUsername,
  USERNAME_PATTERN,
  USERNAME_RULE,
} from '../username';

const normalize = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizeUsername(value) : value;

export class UpdateUsernameDto {
  @Transform(normalize)
  @IsString()
  @Matches(USERNAME_PATTERN, {
    message: USERNAME_RULE,
  })
  username: string;
}

export class UsernameQueryDto {
  @Transform(normalize)
  @IsString()
  u: string;
}
