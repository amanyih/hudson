import { afterEach, describe, expect, it } from 'vitest';
import {
  grandPrixTime,
  slotAt,
} from '../../../src/grand-prix/grand-prix.service';

const at = { hour: 19, minute: 0 };

describe('slotAt', () => {
  it("is today's race before it starts, with the lobby 15 minutes earlier", () => {
    const slot = slotAt(new Date('2026-12-17T10:00:00Z'), at);
    expect(slot).toMatchObject({
      date: '2026-12-17',
      name: 'Grand Prix · 17 Dec',
    });
    expect(slot.startsAt.toISOString()).toBe('2026-12-17T19:00:00.000Z');
    expect(slot.opensAt.toISOString()).toBe('2026-12-17T18:45:00.000Z');
  });

  it('stays on today for ten minutes after the start, then moves to tomorrow', () => {
    expect(slotAt(new Date('2026-12-17T19:09:00Z'), at).date).toBe(
      '2026-12-17',
    );
    expect(slotAt(new Date('2026-12-17T19:10:00Z'), at).date).toBe(
      '2026-12-18',
    );
  });

  it('crosses month and year ends', () => {
    expect(slotAt(new Date('2026-12-31T23:00:00Z'), at).date).toBe(
      '2027-01-01',
    );
  });
});

describe('grandPrixTime', () => {
  const saved = process.env.GRAND_PRIX_HOUR;
  afterEach(() => {
    if (saved === undefined) delete process.env.GRAND_PRIX_HOUR;
    else process.env.GRAND_PRIX_HOUR = saved;
  });

  it('is 19:00 UTC unless GRAND_PRIX_HOUR says otherwise', () => {
    delete process.env.GRAND_PRIX_HOUR;
    expect(grandPrixTime()).toEqual({ hour: 19, minute: 0 });
    process.env.GRAND_PRIX_HOUR = '7';
    expect(grandPrixTime()).toEqual({ hour: 7, minute: 0 });
    process.env.GRAND_PRIX_HOUR = '31';
    expect(grandPrixTime()).toEqual({ hour: 19, minute: 0 });
  });
});
