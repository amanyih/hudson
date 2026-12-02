import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bearer, sign } from '../../support/auth';
import { setUpApp } from '../../support/app';
import { createUser, earnedBadges, tokenFor, xpOf } from '../../factories/user';

/**
 * Every protected route goes through Better Auth tokens: the API verifies
 * them against the web app's keys and provisions a Hudson user on first
 * sight. These tests pin down who gets in, and what an account starts with.
 */
describe('Authentication', () => {
  const app = setUpApp();
  const me = (token?: string) => {
    const req = app().http().get('/api/user/me');
    return token ? req.set(bearer(token)) : req;
  };

  describe('rejecting requests', () => {
    it('rejects a request without a token', async () => {
      const res = await me().expect(401);
      expect(res.body.message).toMatch(/missing authentication token/i);
    });

    it('rejects an Authorization header that is not a Bearer token', async () => {
      const { token } = await tokenFor();
      await app()
        .http()
        .get('/api/user/me')
        .set('Authorization', `Basic ${token}`)
        .expect(401);
    });

    it('rejects a malformed token', async () => {
      await me('not-a-jwt').expect(401);
    });

    it('rejects an expired token', async () => {
      const token = await sign({ sub: randomUUID() }, { expired: true });
      const res = await me(token).expect(401);
      expect(res.body.message).toMatch(/invalid or expired/i);
    });

    it('rejects a token from another issuer', async () => {
      const token = await sign(
        { sub: randomUUID() },
        { issuer: 'https://evil.test' },
      );
      await me(token).expect(401);
    });

    it('rejects a token for another audience', async () => {
      const previous = process.env.BETTER_AUTH_JWT_AUDIENCE;
      process.env.BETTER_AUTH_JWT_AUDIENCE = 'someone-else';
      const token = await sign({ sub: randomUUID() });
      process.env.BETTER_AUTH_JWT_AUDIENCE = previous;
      await me(token).expect(401);
    });

    it('rejects a token without a subject', async () => {
      const token = await sign({ email: 'nobody@example.test' });
      const res = await me(token).expect(401);
      expect(res.body.message).toMatch(/missing subject/i);
    });

    it('rejects a token whose signature was tampered with', async () => {
      const { token } = await tokenFor();
      const [header, payload] = token.split('.');
      await me(`${header}.${payload}.${'A'.repeat(86)}`).expect(401);
    });

    it('does not create an account for a rejected token', async () => {
      await me('nope').expect(401);
      expect(await app().prisma.user.count()).toBe(0);
    });
  });

  describe('public routes', () => {
    it('answer without a token', async () => {
      await app().http().get('/api/badge').expect(200);
      await app().http().get('/api/stats/public').expect(200);
    });

    it('still answer when the token is invalid', async () => {
      await app().http().get('/api/badge').set(bearer('garbage')).expect(200);
    });
  });

  describe('provisioning on the first request', () => {
    it('creates the account with a random handle and the given name', async () => {
      const issued = await tokenFor({ name: 'Ada Lovelace' });
      const res = await me(issued.token).expect(200);
      const user = res.body.data;
      expect(user.email).toBe(issued.email);
      expect(user.username).toMatch(/^[a-z]+_[a-z]+_\d{4,6}$/);
      expect(user.UserData.displayName).toBe('Ada Lovelace');
      expect(user.Config).toBeTruthy();
      expect(user.verified).toBe(true);
      expect(user.isGuest).toBe(false);
    });

    it('never derives the handle from the email or the name', async () => {
      const res = await me(
        (
          await tokenFor({
            name: 'Private Person',
            email: 'private.person@example.test',
          })
        ).token,
      ).expect(200);
      expect(res.body.data.username).not.toContain('private');
      expect(res.body.data.username).not.toContain('person');
    });

    it('shows the handle as the display name when there is no name', async () => {
      const token = await sign({
        sub: randomUUID(),
        email: 'no.name@example.test',
        emailVerified: true,
      });
      const user = (await me(token).expect(200)).body.data;
      expect(user.UserData.displayName).toBe(user.username);
    });

    it('gives an account without an email a private placeholder address', async () => {
      const sub = randomUUID();
      const token = await sign({ sub, name: 'No Email' });
      const user = (await me(token).expect(200)).body.data;
      expect(user.email).toBe(`${sub}@better-auth.local`);
    });

    it('uses the picture as the avatar', async () => {
      const token = await sign({
        sub: randomUUID(),
        email: 'pic@example.test',
        name: 'Pic',
        picture: 'https://example.test/me.png',
      });
      const user = (await me(token).expect(200)).body.data;
      expect(user.UserData.avatar).toBe('https://example.test/me.png');
    });

    it('marks a guest (anonymous) session as a guest account', async () => {
      const issued = await tokenFor({ guest: true, verified: false });
      const user = (await me(issued.token).expect(200)).body.data;
      expect(user.isGuest).toBe(true);
      expect(user.verified).toBe(false);
    });

    it('creates one account even for concurrent first requests', async () => {
      const issued = await tokenFor({ name: 'Ada' });
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => me(issued.token)),
      );
      expect(responses.map(r => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(new Set(responses.map(r => r.body.data.id)).size).toBe(1);
      expect(await app().prisma.user.count()).toBe(1);
    });

    it('returns the same account on every later request', async () => {
      const issued = await tokenFor();
      const first = (await me(issued.token)).body.data;
      const again = (await me(issued.token)).body.data;
      expect(again.id).toBe(first.id);
      expect(again.username).toBe(first.username);
    });

    it('never returns secrets or the auth subject', async () => {
      const user = (await me((await tokenFor()).token)).body.data;
      expect(user).not.toHaveProperty('passwordHash');
      expect(user).not.toHaveProperty('betterAuthSubject');
      expect(user).not.toHaveProperty('googleId');
    });
  });

  describe('existing accounts with the same email', () => {
    it('adopts an unlinked account when the email is verified', async () => {
      const legacy = await app().prisma.user.create({
        data: { email: 'old@example.test', username: 'old_account' },
      });
      const issued = await tokenFor({
        email: 'old@example.test',
        verified: true,
      });
      const user = (await me(issued.token).expect(200)).body.data;
      expect(user.id).toBe(legacy.id);
      expect(user.username).toBe('old_account');
      expect(user.verified).toBe(true);
    });

    it('does not adopt it through an unverified email', async () => {
      await app().prisma.user.create({
        data: { email: 'taken@example.test', username: 'taken_user' },
      });
      const attacker = await tokenFor({
        email: 'taken@example.test',
        verified: false,
      });
      await me(attacker.token).expect(409);
      const legacy = await app().prisma.user.findUniqueOrThrow({
        where: { email: 'taken@example.test' },
      });
      expect(legacy.betterAuthSubject).toBeNull();
    });

    it('does not take over an account already linked to someone else', async () => {
      const owner = await createUser(app(), { email: 'mine@example.test' });
      const other = await tokenFor({
        email: 'mine@example.test',
        verified: true,
      });
      await me(other.token).expect(409);
      const stored = await app().prisma.user.findUniqueOrThrow({
        where: { id: owner.id },
      });
      expect(stored.betterAuthSubject).toBe(owner.sub);
    });
  });

  describe('keeping the account in step with Better Auth', () => {
    it('marks the account verified once the email is, and awards the Verified badge', async () => {
      const user = await createUser(app(), { verified: false });
      expect(await earnedBadges(app(), user)).not.toContain('email_verified');
      const verified = await tokenFor({
        sub: user.sub,
        email: user.email,
        verified: true,
      });
      const body = (await me(verified.token).expect(200)).body.data;
      expect(body.verified).toBe(true);
      expect(await earnedBadges(app(), user)).toContain('email_verified');
      expect(await xpOf(app(), user)).toBe(100);
    });

    it('awards the Verified badge to an account that signs up verified', async () => {
      const user = await createUser(app(), { verified: true });
      expect(await earnedBadges(app(), user)).toContain('email_verified');
    });

    it('never awards it to a guest', async () => {
      const guest = await createUser(app(), { guest: true, verified: true });
      expect(await earnedBadges(app(), guest)).not.toContain('email_verified');
    });

    it('never un-verifies an account', async () => {
      const user = await createUser(app(), { verified: true });
      const stale = await tokenFor({
        sub: user.sub,
        email: user.email,
        verified: false,
      });
      expect((await me(stale.token)).body.data.verified).toBe(true);
    });

    it('turns two-factor on and off with the token, awarding Locked In once', async () => {
      const user = await createUser(app());
      const on = await tokenFor({
        sub: user.sub,
        email: user.email,
        twoFactor: true,
      });
      expect((await me(on.token)).body.data.twoFactor).toBe(true);
      expect(await earnedBadges(app(), user)).toContain('two_factor');

      const off = await tokenFor({
        sub: user.sub,
        email: user.email,
        twoFactor: false,
      });
      expect((await me(off.token)).body.data.twoFactor).toBe(false);
      // A badge, once earned, is kept.
      expect(await earnedBadges(app(), user)).toContain('two_factor');
    });

    it('records two-factor on an account that arrives with it, awarding Locked In', async () => {
      const user = await createUser(app(), { twoFactor: true });
      expect((await me(user.token)).body.data.twoFactor).toBe(true);
      expect(await earnedBadges(app(), user)).toContain('two_factor');
    });

    it('leaves two-factor alone when the token does not mention it', async () => {
      const user = await createUser(app(), { twoFactor: true });
      const silent = await tokenFor({ sub: user.sub, email: user.email });
      expect((await me(silent.token)).body.data.twoFactor).toBe(true);
    });
  });

  describe('removed legacy endpoints', () => {
    it.each([
      ['post', '/api/auth/login'],
      ['post', '/api/auth/signup'],
      ['get', '/api/user'],
      ['post', '/api/user'],
    ] as const)('%s %s is gone', async (method, path) => {
      const user = await createUser(app());
      await app().http()[method](path).set(user.auth).send({}).expect(404);
    });
  });
});
