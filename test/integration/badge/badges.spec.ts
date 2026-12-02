import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { BADGE_DEFINITIONS } from '../../../src/badge/badge.definitions';

describe('Badges', () => {
  const app = setUpApp();

  describe('GET /api/badge', () => {
    it('lists every badge, in the defined order, without signing in', async () => {
      const badges = (await app().http().get('/api/badge').expect(200)).body
        .data;
      expect(badges.map((b: { key: string }) => b.key)).toEqual(
        BADGE_DEFINITIONS.map(b => b.key),
      );
    });

    it('describes each badge for display', async () => {
      const badges = (await app().http().get('/api/badge')).body.data;
      for (const badge of badges) {
        expect(badge).toMatchObject({
          id: expect.any(String),
          key: expect.any(String),
          name: expect.any(String),
          description: expect.any(String),
          icon: expect.any(String),
          xp: expect.any(Number),
          type: expect.any(String),
        });
        expect(badge.xp).toBeGreaterThan(0);
      }
    });
  });

  describe('GET /api/badge/:id', () => {
    it('returns one badge', async () => {
      const [first] = (await app().http().get('/api/badge')).body.data;
      const one = (await app().http().get(`/api/badge/${first.id}`).expect(200))
        .body.data;
      expect(one).toEqual(first);
    });

    it('answers 404 for an unknown badge and 400 for a bad id', async () => {
      await app().http().get(`/api/badge/${randomUUID()}`).expect(404);
      await app().http().get('/api/badge/speedy').expect(400);
    });
  });

  it('cannot be changed over the API', async () => {
    await app().http().post('/api/badge').send({ key: 'free_xp' }).expect(404);
  });
});
