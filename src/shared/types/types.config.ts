import * as registry from '../languages.json';

export enum MODE {
  WORDS = 'WORDS',
  TIME = 'TIME',
}

export enum SUBMODE {
  TWENTY_FIVE = 25,
  FIFTY = 50,
  HUNDRED = 100,

  FIFTEEN_SECONDS = 15,
  THIRTY_SECONDS = 30,
  SIXTY_SECONDS = 60,
  ONE_TWENTY = 120,
}

export enum BADGETYPE {
  WPM = 'WPM',
  ACCURACY = 'ACCURACY',
  TESTS = 'TESTS',
  TIME = 'TIME',
}

export enum THEME {
  SYSTEM = 'SYSTEM',
  LIGHT = 'LIGHT',
  DARK = 'DARK',
}

/** Shared with the web app (tmcqueen/features/shared/languages.json). */
type LanguageEntry = {
  id: string;
  code: string;
  name: string;
  dir: 'ltr' | 'rtl';
  file: string;
};
// CommonJS (the Nest build) gives the array itself; ES module loaders (the
// test runner) wrap JSON as `{ default: [...] }`.
const entries = ((registry as { default?: unknown }).default ??
  registry) as LanguageEntry[];
export const LANGUAGE_INFO: LanguageEntry[] = Array.from(entries);
export const LANGUAGES = LANGUAGE_INFO.map(l => l.id);
export type Language = string;

/** What kind of practice produced a result. */
export const PRACTICE_KINDS = [
  'free',
  'adaptive',
  'drill',
  'lesson',
  'text',
  'daily',
  'custom',
] as const;
export type PracticeKind = (typeof PRACTICE_KINDS)[number];
/** Kinds that count toward personal bests and the leaderboard. */
export const RANKED_KINDS: PracticeKind[] = ['free', 'adaptive'];

export const TIME_SUBMODES = [15, 30, 60, 120] as const;
export const WORD_SUBMODES = [25, 50, 100] as const;
