import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';

describe('GET /api/health', () => {
  const app = setUpApp();

  it('reports the API and database as up, without signing in', async () => {
    const res = await app().http().get('/api/health').expect(200);
    expect(res.body.data ?? res.body).toMatchObject({ status: 'ok' });
  });
});
