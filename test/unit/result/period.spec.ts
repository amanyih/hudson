import { describe, expect, it } from 'vitest';
import { periodEnd, periodStart } from '../../../src/result/period';

const at = (iso: string) => new Date(iso);

describe('periodStart / periodEnd', () => {
  it('weeks run Monday to Monday, UTC', () => {
    // Wednesday 16 Dec 2026.
    const wed = at('2026-12-16T22:15:00Z');
    expect(periodStart('week', wed).toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
    expect(periodEnd('week', wed).toISOString()).toBe(
      '2026-12-21T00:00:00.000Z',
    );
  });

  it('a Sunday belongs to the week that began the Monday before', () => {
    expect(periodStart('week', at('2026-12-20T23:59:00Z')).toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
    expect(periodStart('week', at('2026-12-21T00:00:00Z')).toISOString()).toBe(
      '2026-12-21T00:00:00.000Z',
    );
  });

  it('weeks cross month and year ends', () => {
    expect(periodStart('week', at('2027-01-01T10:00:00Z')).toISOString()).toBe(
      '2026-12-28T00:00:00.000Z',
    );
  });

  it('months start on the first, and December rolls into January', () => {
    const dec = at('2026-12-16T12:00:00Z');
    expect(periodStart('month', dec).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(periodEnd('month', dec).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });
});
