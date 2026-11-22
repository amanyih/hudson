import { Transform } from 'class-transformer';
import {
  isURL,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  registerDecorator,
} from 'class-validator';

/** Built-in gradient avatars the web app knows how to draw. */
export const AVATAR_PRESET = /^preset:[a-z]{2,16}$/;

/** '' (none), a built-in preset, or an https image URL. */
function IsAvatar() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isAvatar',
      target: object.constructor,
      propertyName,
      options: {
        message: 'avatar must be an https image URL or a built-in avatar',
      },
      validator: {
        validate: (value: unknown) =>
          value === '' ||
          (typeof value === 'string' &&
            (AVATAR_PRESET.test(value) ||
              isURL(value, { protocols: ['https'], require_protocol: true }))),
      },
    });
}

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
  @IsAvatar()
  @MaxLength(500)
  avatar?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(280)
  bio?: string;
}
