import type { TestApp } from '../support/app';
import {
  practiceResult,
  PracticeResultOptions,
} from '../fixtures/practice-result';
import type { TestUser } from './user';

/** Saves a practice result whose numbers add up (passes plausibility). */
export async function saveResult(
  app: TestApp,
  user: TestUser,
  options: PracticeResultOptions = {},
) {
  const res = await app
    .http()
    .post('/api/result')
    .set(user.auth)
    .send(practiceResult(options))
    .expect(201);
  return res.body.data;
}

/** Saves one result per speed, oldest first. */
export async function saveResults(
  app: TestApp,
  user: TestUser,
  speeds: number[],
  options: PracticeResultOptions = {},
) {
  const saved = [];
  for (const wpm of speeds)
    saved.push(await saveResult(app, user, { ...options, wpm }));
  return saved;
}
