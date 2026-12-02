import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';

const ADMIN = 'admin@example.test';

describe('Feedback', () => {
  const app = setUpApp();
  const send = (body: object, user?: TestUser) => {
    const req = app()
      .http()
      .post('/api/feedback')
      .set('User-Agent', 'TestBrowser/1.0');
    return (user ? req.set(user.auth) : req).send(body);
  };
  const previous = {
    admins: process.env.ADMIN_EMAILS,
    limit: process.env.FEEDBACK_RATE_LIMIT_PER_MINUTE,
  };
  beforeEach(() => {
    process.env.ADMIN_EMAILS = ` ${ADMIN.toUpperCase()} , other@example.test`;
    // Signed-out senders are limited by IP, and every test shares one.
    process.env.FEEDBACK_RATE_LIMIT_PER_MINUTE = '1000';
  });
  afterEach(() => {
    process.env.ADMIN_EMAILS = previous.admins;
    process.env.FEEDBACK_RATE_LIMIT_PER_MINUTE = previous.limit;
  });

  describe('POST /api/feedback', () => {
    it('takes feedback from anyone, with an address for a reply', async () => {
      const res = await send({
        kind: 'bug',
        message: '  The caret jumps.  ',
        page: '/typing/practice',
        email: 'me@example.test',
      }).expect(201);
      expect(res.body.data).toEqual({
        id: expect.any(String),
        kind: 'bug',
        createdAt: expect.any(String),
      });
      expect(await app().prisma.feedback.findFirstOrThrow()).toMatchObject({
        kind: 'bug',
        message: 'The caret jumps.',
        page: '/typing/practice',
        email: 'me@example.test',
        userAgent: 'TestBrowser/1.0',
        userId: null,
        status: 'new',
      });
    });

    it("uses a signed-in user's account and address", async () => {
      const user = await createUser(app(), { email: 'real@example.test' });
      await send(
        {
          kind: 'idea',
          message: 'Dark mode for races',
          email: 'typed@example.test',
        },
        user,
      ).expect(201);
      expect(await app().prisma.feedback.findFirstOrThrow()).toMatchObject({
        userId: user.id,
        email: 'real@example.test',
      });
    });

    it("does not link a guest's feedback to their guest account", async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      await send({ kind: 'other', message: 'Hello there' }, guest).expect(201);
      expect(
        (await app().prisma.feedback.findFirstOrThrow()).userId,
      ).toBeNull();
    });

    it.each([
      ['an unknown kind', { kind: 'rant', message: 'Too short?' }],
      ['a message under 5 characters', { kind: 'bug', message: ' hi ' }],
      [
        'a message over 4000 characters',
        { kind: 'bug', message: 'x'.repeat(4001) },
      ],
      [
        'an invalid email',
        { kind: 'bug', message: 'Broken thing', email: 'not-an-email' },
      ],
      [
        'a page over 300 characters',
        { kind: 'bug', message: 'Broken thing', page: '/'.repeat(301) },
      ],
    ])('rejects %s', async (_, body) => {
      await send(body).expect(400);
    });

    it('limits how much one sender sends a minute', async () => {
      const user = await createUser(app());
      process.env.FEEDBACK_RATE_LIMIT_PER_MINUTE = '2';
      await send({ kind: 'idea', message: 'Idea one' }, user).expect(201);
      await send({ kind: 'idea', message: 'Idea two' }, user).expect(201);
      await send({ kind: 'idea', message: 'Idea three' }, user).expect(429);
    });
  });

  describe('reading and triage (admins only)', () => {
    const list = (user: TestUser, status?: string) =>
      app()
        .http()
        .get('/api/feedback')
        .query(status ? { status } : {})
        .set(user.auth);

    it('lists new feedback for an admin, newest first, with who sent it', async () => {
      const admin = await createUser(app(), { email: ADMIN });
      const sender = await createUser(app(), { name: 'Sender' });
      await send({ kind: 'bug', message: 'First report' }).expect(201);
      await send({ kind: 'idea', message: 'Second report' }, sender).expect(
        201,
      );
      const rows = (await list(admin).expect(200)).body.data;
      expect(rows.map((r: { message: string }) => r.message)).toEqual([
        'Second report',
        'First report',
      ]);
      expect(rows[0].User).toMatchObject({
        username: sender.username,
        UserData: { displayName: 'Sender' },
      });
    });

    it('filters by status, or shows all', async () => {
      const admin = await createUser(app(), { email: ADMIN });
      const { body } = await send({ kind: 'bug', message: 'Fixed already' });
      await send({ kind: 'bug', message: 'Still open' });
      await app()
        .http()
        .patch(`/api/feedback/${body.data.id}`)
        .set(admin.auth)
        .send({ status: 'done' })
        .expect(200);
      const messages = async (status?: string) =>
        (await list(admin, status).expect(200)).body.data.map(
          (r: { message: string }) => r.message,
        );
      expect(await messages()).toEqual(['Still open']);
      expect(await messages('done')).toEqual(['Fixed already']);
      expect(await messages('all')).toHaveLength(2);
      await list(admin, 'archived').expect(400);
    });

    it('updates the status', async () => {
      const admin = await createUser(app(), { email: ADMIN });
      const { body } = await send({ kind: 'bug', message: 'Look at this' });
      const res = await app()
        .http()
        .patch(`/api/feedback/${body.data.id}`)
        .set(admin.auth)
        .send({ status: 'seen' })
        .expect(200);
      expect(res.body.data).toEqual({ id: body.data.id, status: 'seen' });
      await app()
        .http()
        .patch(`/api/feedback/${body.data.id}`)
        .set(admin.auth)
        .send({ status: 'closed' })
        .expect(400);
      await app()
        .http()
        .patch(`/api/feedback/${randomUUID()}`)
        .set(admin.auth)
        .send({ status: 'seen' })
        .expect(404);
    });

    it('refuses everyone who is not an admin', async () => {
      const user = await createUser(app());
      await list(user).expect(403);
      await app()
        .http()
        .patch(`/api/feedback/${randomUUID()}`)
        .set(user.auth)
        .send({ status: 'seen' })
        .expect(403);
      await app().http().get('/api/feedback').expect(401);
    });

    it('refuses an admin address that has not been verified', async () => {
      const impostor = await createUser(app(), {
        email: ADMIN,
        verified: false,
      });
      await list(impostor).expect(403);
    });
  });
});
