import { describe, expect, it } from 'vitest';
import {
  isValidUsername,
  normalizeUsername,
  randomUsername,
} from '../../../src/user/username';

describe('usernames', () => {
  it('generates Reddit-style handles that are always valid', () => {
    for (let i = 0; i < 500; i++) {
      const handle = randomUsername();
      expect(handle).toMatch(/^[a-z]+_[a-z]+_\d{4}$/);
      expect(isValidUsername(handle)).toBe(true);
      const long = randomUsername(6);
      expect(long.length).toBeLessThanOrEqual(20);
      expect(isValidUsername(long)).toBe(true);
    }
  });

  it('validates and normalizes handles', () => {
    expect(normalizeUsername(' @Sally_C ')).toBe('sally_c');
    expect(isValidUsername('sally_c')).toBe(true);
    expect(isValidUsername('sally')).toBe(true);
    expect(isValidUsername('sal')).toBe(false); // under 5
    expect(isValidUsername('has space')).toBe(false);
    expect(isValidUsername('admin')).toBe(false);
  });
});
