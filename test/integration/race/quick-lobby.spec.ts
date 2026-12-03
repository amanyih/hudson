import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { bearer } from '../../support/auth';
import { tokenFor } from '../../factories/user';

/**
 * Joining a quick lobby, with production timings: a lobby fills for 10 s,
 * a second racer moves the start up to 4 s away, and it stops taking racers
 * 1 s before. The other race tests shrink these to stay fast, which makes
 * who-lands-where depend on machine speed; here there's room to spare.
 * (Each test file runs in its own process, so these stay in this file.)
 */
const FILL_MS = 10_000;
const JOINED_MS = 4_000;
process.env.RACE_QUICK_FILL_MS = String(FILL_MS);
process.env.RACE_QUICK_JOINED_MS = String(JOINED_MS);

type Lobby = {
  id: string;
  quick: boolean;
  participants: { id: string }[];
};

describe('POST /api/race/quick (joining a lobby)', () => {
  const app = setUpApp();
  const quick = (user: { token: string }) =>
    app()
      .http()
      .post('/api/race/quick')
      .set(bearer(user.token))
      .send({})
      .expect(201)
      .then(res => res.body.data as Lobby);

  it('puts people who press it together into one lobby that starts sooner', async () => {
    const [a, b, c] = await Promise.all([tokenFor(), tokenFor(), tokenFor()]);
    // Pressed at the same moment: still one lobby.
    const [first, second] = await Promise.all([quick(a), quick(b)]);
    expect(second.id).toBe(first.id);
    const third = await quick(c);
    expect(third.id).toBe(first.id);
    expect(third.quick).toBe(true);
    expect(third.participants).toHaveLength(3);
    // Pressing again doesn't make a second seat or lobby.
    expect((await quick(a)).participants).toHaveLength(3);

    const stored = await app().prisma.race.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(stored.isPublic).toBe(true);
    // A second racer moved the start up from the fill time to "soon".
    const startsIn = stored.quickStartAt!.getTime() - Date.now();
    expect(startsIn).toBeLessThanOrEqual(JOINED_MS);
    expect(startsIn).toBeLessThan(FILL_MS - JOINED_MS);
  });
});
