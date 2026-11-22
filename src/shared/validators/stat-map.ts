import { registerDecorator } from 'class-validator';

/** key → [attempts, misses, latencySum, latencyCount] */
export type StatMap = Record<string, [number, number, number, number]>;

/**
 * A compact map of per-key (or per-bigram) counts. Keys are 1–`keyLength`
 * characters; values are four non-negative numbers with misses ≤ attempts.
 */
export function IsStatMap(maxEntries: number, keyLength: number) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isStatMap',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a map of key → counts` },
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) return true;
          if (typeof value !== 'object' || Array.isArray(value)) return false;
          const entries = Object.entries(value as Record<string, unknown>);
          if (entries.length > maxEntries) return false;
          return entries.every(([key, counts]) => {
            const length = Array.from(key).length;
            if (length < 1 || length > keyLength) return false;
            if (!Array.isArray(counts) || counts.length !== 4) return false;
            if (
              !counts.every(
                n => typeof n === 'number' && Number.isFinite(n) && n >= 0,
              )
            )
              return false;
            const [attempts, misses, , latencyCount] = counts as number[];
            return (
              Number.isInteger(attempts) &&
              Number.isInteger(misses) &&
              Number.isInteger(latencyCount) &&
              misses <= attempts &&
              latencyCount <= attempts &&
              attempts <= 100_000
            );
          });
        },
      },
    });
}
