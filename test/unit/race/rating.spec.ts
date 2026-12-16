import { describe, expect, it } from 'vitest';
import {
  expectedScore,
  isProvisional,
  ratingChanges,
  START_RATING,
} from '../../../src/race/rating';

const racer = (
  id: string,
  rank: number,
  rating = START_RATING,
  races = 20,
) => ({
  id,
  rank,
  rating,
  races,
});

describe('expectedScore', () => {
  it('is even between equals and favours the higher rating', () => {
    expect(expectedScore(1000, 1000)).toBe(0.5);
    expect(expectedScore(1400, 1000)).toBeCloseTo(0.909, 3);
    expect(expectedScore(1000, 1400)).toBeCloseTo(0.091, 3);
  });
});

describe('ratingChanges', () => {
  it('needs two rated racers', () => {
    expect(ratingChanges([]).size).toBe(0);
    expect(ratingChanges([racer('a', 1)]).size).toBe(0);
  });

  it('moves equals by half of K, winner up and loser down', () => {
    const changes = ratingChanges([racer('a', 1), racer('b', 2)]);
    expect(changes.get('a')).toBe(16);
    expect(changes.get('b')).toBe(-16);
  });

  it('pays more for beating a stronger racer than a weaker one', () => {
    const upset = ratingChanges([
      racer('low', 1, 1000),
      racer('high', 2, 1400),
    ]);
    const expected = ratingChanges([
      racer('high', 1, 1400),
      racer('low', 2, 1000),
    ]);
    expect(upset.get('low')).toBe(29);
    expect(expected.get('high')).toBe(3);
  });

  it('counts a race as one game, however many are in it', () => {
    const four = ratingChanges([
      racer('a', 1),
      racer('b', 2),
      racer('c', 3),
      racer('d', 4),
    ]);
    expect(four.get('a')).toBe(16);
    expect(four.get('b')).toBe(5);
    expect(four.get('c')).toBe(-5);
    expect(four.get('d')).toBe(-16);
    expect([...four.values()].reduce((s, v) => s + v, 0)).toBe(0);
  });

  it('treats a shared place as a draw', () => {
    const tie = ratingChanges([racer('a', 1), racer('b', 1)]);
    expect(tie.get('a')).toBe(0);
    expect(tie.get('b')).toBe(0);
  });

  it('moves new racers faster', () => {
    const changes = ratingChanges([
      racer('new', 1, 1000, 0),
      racer('old', 2, 1000, 30),
    ]);
    expect(changes.get('new')).toBe(24);
    expect(changes.get('old')).toBe(-16);
  });

  it('never takes a rating below the floor', () => {
    const changes = ratingChanges([racer('a', 1, 105), racer('b', 2, 105)]);
    expect(changes.get('a')).toBe(16);
    expect(changes.get('b')).toBe(-5);
  });
});

describe('isProvisional', () => {
  it('lasts the first ten rated races', () => {
    expect(isProvisional(0)).toBe(true);
    expect(isProvisional(9)).toBe(true);
    expect(isProvisional(10)).toBe(false);
  });
});
