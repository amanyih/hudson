import { Transform } from 'class-transformer';
import { IsString, Matches } from 'class-validator';
import { normalizeUsername, USERNAME_PATTERN } from '../username';

const normalize = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizeUsername(value) : value;

export class UpdateUsernameDto {
  @Transform(normalize)
  @IsString()
  @Matches(USERNAME_PATTERN, {
    message: 'Usernames are 3–20 lowercase letters, numbers or underscores',
  })
  username: string;
}

export class UsernameQueryDto {
  @Transform(normalize)
  @IsString()
  u: string;
}
