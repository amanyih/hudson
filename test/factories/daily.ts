import type { TestApp } from '../support/app';
import { saveResult } from './result';
import type { TestUser } from './user';

/** Today's challenge (created on first request). */
export async function todaysChallenge(app: TestApp, language = 'english') {
  const res = await app
    .http()
    .get('/api/daily/today')
    .query({ language })
    .expect(200);
  return res.body.data as {
    id: string;
    date: string;
    words: number;
    text: string;
  };
}

/** A run of the daily challenge: a words test of the daily's length. */
export function playDaily(
  app: TestApp,
  user: TestUser,
  daily: { id: string; words: number },
  options: Record<string, unknown> = {},
) {
  return saveResult(app, user, {
    kind: 'daily',
    dailyId: daily.id,
    mode: 'WORDS',
    submode: daily.words,
    duration: 30_000,
    ...options,
  });
}
