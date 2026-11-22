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

export const LANGUAGES = ['english', 'amharic'] as const;
export type Language = (typeof LANGUAGES)[number];

export const TIME_SUBMODES = [15, 30, 60, 120] as const;
export const WORD_SUBMODES = [25, 50, 100] as const;
