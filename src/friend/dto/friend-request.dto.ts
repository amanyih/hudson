import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { normalizeUsername } from '../../user/username';

export class FriendRequestDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeUsername(value) : value,
  )
  @IsString()
  @Length(3, 20)
  username: string;
}
