import { randomInt } from 'node:crypto';

const FIRST = [
  'Midnight',
  'Canyon',
  'Neon',
  'Thunder',
  'Desert',
  'Velvet',
  'Copper',
  'Turbo',
  'Silver',
  'Coastal',
  'Redline',
  'Lunar',
  'Rapid',
  'Golden',
  'Highway',
  'Crimson',
];

const SECOND = [
  'Sprint',
  'Dash',
  'Grand Prix',
  'Rally',
  'Showdown',
  'Classic',
  'Derby',
  'Circuit',
  'Run',
  'Cup',
  'Time Trial',
  'Shootout',
];

/** A friendly default name like "Neon Grand Prix". */
export function generateRaceName() {
  return `${FIRST[randomInt(FIRST.length)]} ${SECOND[randomInt(SECOND.length)]}`;
}
