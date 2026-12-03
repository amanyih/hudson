import { describe, expect, it } from 'vitest';
import { createUser } from '../../factories/user';
import { setUpApp } from '../../support/app';
import { captureLogs, LEVEL } from '../../support/logs';

async function eventually(check: () => void, timeoutMs = 2_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      return check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
}

describe('Socket logs', () => {
  const logs = captureLogs();
  const app = setUpApp({ override: logs.override });

  it.each(['/race', '/notifications'])(
    'records connects and disconnects on %s with the user id',
    async namespace => {
      const user = await createUser(app());
      const socket = await app().socket(user.token, namespace);
      await eventually(() =>
        expect(
          logs.lines.find(l => l.msg === 'Socket connected'),
        ).toMatchObject({
          level: LEVEL.debug,
          context: 'Socket',
          namespace,
          userId: user.id,
          socketId: socket.id,
        }),
      );

      socket.disconnect();
      await eventually(() =>
        expect(
          logs.lines.find(l => l.msg === 'Socket disconnected'),
        ).toMatchObject({
          namespace,
          userId: user.id,
          reason: expect.any(String),
        }),
      );
    },
  );

  it('records why a connection was refused, without the token', async () => {
    await expect(app().socket('')).rejects.toThrow('Unauthorized');
    await expect(app().socket('forged.token.value')).rejects.toThrow(
      'Unauthorized',
    );
    await eventually(() => {
      const rejected = logs.lines.filter(l => l.msg === 'Socket rejected');
      expect(rejected.map(l => l.reason)).toEqual([
        'missing-token',
        'invalid-token',
      ]);
      expect(rejected.every(l => l.level === LEVEL.debug)).toBe(true);
    });
    expect(logs.text()).not.toContain('forged.token.value');
  });
});
