import { IsIn, IsInt, Max, Min, registerDecorator } from 'class-validator';
import { LANGUAGES } from '../../shared/types/types.config';

/** letter → [speed wpm, accuracy 0–1, presses], at most 120 letters. */
function IsLessonKeys() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isLessonKeys',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must map letters to stats` },
      validator: {
        validate(value: unknown) {
          if (!value || typeof value !== 'object' || Array.isArray(value))
            return false;
          const entries = Object.entries(value as Record<string, unknown>);
          if (entries.length > 120) return false;
          return entries.every(
            ([key, v]) =>
              Array.from(key).length === 1 &&
              Array.isArray(v) &&
              v.length === 3 &&
              v.every(n => typeof n === 'number' && Number.isFinite(n)) &&
              v[0] >= 0 &&
              v[0] <= 400 &&
              v[1] >= 0 &&
              v[1] <= 1 &&
              Number.isInteger(v[2]) &&
              v[2] >= 0,
          );
        },
      },
    });
}

export class LessonProgressDto {
  @IsIn(LANGUAGES)
  language: string;

  @IsInt()
  @Min(1)
  @Max(120)
  unlocked: number;

  @IsLessonKeys()
  keys: Record<string, [number, number, number]>;
}
