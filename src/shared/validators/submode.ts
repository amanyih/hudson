import { registerDecorator, ValidationArguments } from 'class-validator';

/** Custom lengths: defaults are suggestions, any length in range is allowed. */
export const SUBMODE_RANGE = {
  TIME: { min: 5, max: 3600 },
  WORDS: { min: 5, max: 1000 },
} as const;

/** Race texts are always word counts. */
export const RACE_WORDS_RANGE = { min: 10, max: 300 } as const;

/**
 * `submode` must be a whole number within the range for the object's `mode`
 * (seconds for TIME, words for WORDS).
 */
export function IsSubmodeForMode() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isSubmodeForMode',
      target: object.constructor,
      propertyName,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const mode = (args.object as { mode?: string }).mode;
          const range =
            SUBMODE_RANGE[mode as keyof typeof SUBMODE_RANGE] ??
            SUBMODE_RANGE.TIME;
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= range.min &&
            value <= range.max
          );
        },
        defaultMessage(args: ValidationArguments) {
          const mode = (args.object as { mode?: string }).mode;
          return mode === 'WORDS'
            ? `submode must be ${SUBMODE_RANGE.WORDS.min}–${SUBMODE_RANGE.WORDS.max} words`
            : `submode must be ${SUBMODE_RANGE.TIME.min}–${SUBMODE_RANGE.TIME.max} seconds`;
        },
      },
    });
}
