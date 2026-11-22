import { WinRuleId } from './race-scoring';

export type RaceTemplate = {
  name: string;
  subMode: number;
  hasPunctuation: boolean;
  hasNumbers: boolean;
  winRule: WinRuleId;
  minAccuracy: number;
};

/** One-click race setups (mirrored in the web app). */
export const RACE_TEMPLATES: Record<string, RaceTemplate> = {
  'short-burst': {
    name: 'Short Burst',
    subMode: 15,
    hasPunctuation: false,
    hasNumbers: false,
    winRule: 'SPEED',
    minAccuracy: 90,
  },
  classic: {
    name: 'Classic',
    subMode: 50,
    hasPunctuation: false,
    hasNumbers: false,
    winRule: 'SCORE',
    minAccuracy: 90,
  },
  endurance: {
    name: 'Endurance Test',
    subMode: 200,
    hasPunctuation: false,
    hasNumbers: false,
    winRule: 'SCORE',
    minAccuracy: 90,
  },
  precision: {
    name: 'Precision',
    subMode: 50,
    hasPunctuation: true,
    hasNumbers: false,
    winRule: 'PRECISION',
    minAccuracy: 90,
  },
  'number-rush': {
    name: 'Number Rush',
    subMode: 40,
    hasPunctuation: false,
    hasNumbers: true,
    winRule: 'SCORE',
    minAccuracy: 90,
  },
  'photo-finish': {
    name: 'Photo Finish',
    subMode: 30,
    hasPunctuation: false,
    hasNumbers: false,
    winRule: 'FIRST_PAST_POST',
    minAccuracy: 95,
  },
};

export const TEMPLATE_IDS = Object.keys(RACE_TEMPLATES);
