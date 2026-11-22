import { isValidUsername, normalizeUsername, slugify } from './username';

describe('usernames', () => {
  it('slugifies display names', () => {
    expect(slugify('Lightning McQueen')).toBe('lightning_mcque');
    expect(slugify('Strip The King Weathers')).toBe('strip_the_king');
    expect(slugify('  Zoë!! ')).toBe('zoe');
    expect(slugify('ab')).toBe('');
    expect(slugify('ሰላም')).toBe('');
    expect(slugify('admin')).toBe('');
  });

  it('validates and normalizes handles', () => {
    expect(normalizeUsername(' @Sally_C ')).toBe('sally_c');
    expect(isValidUsername('sally_c')).toBe(true);
    expect(isValidUsername('sa')).toBe(false);
    expect(isValidUsername('has space')).toBe(false);
    expect(isValidUsername('me')).toBe(false);
  });
});
