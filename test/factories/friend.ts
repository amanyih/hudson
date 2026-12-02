import type { TestApp } from '../support/app';
import { setUsername, TestUser } from './user';

/** `from` asks `to` to be friends; returns the friendship id. */
export async function sendFriendRequest(
  app: TestApp,
  from: TestUser,
  to: TestUser,
): Promise<string> {
  const res = await app
    .http()
    .post('/api/friend/request')
    .set(from.auth)
    .send({ username: to.username })
    .expect(201);
  return res.body.data.friendshipId;
}

export async function makeFriends(app: TestApp, a: TestUser, b: TestUser) {
  const id = await sendFriendRequest(app, a, b);
  await app.http().post(`/api/friend/${id}/accept`).set(b.auth).expect(201);
  return id;
}

export { setUsername };
