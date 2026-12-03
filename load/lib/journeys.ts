/**
 * What real people do on the site, as k6 iterations. Each journey sends the
 * requests the site sends (see tmcqueen's API calls) with human pauses.
 */
import { Rate, Trend } from 'k6/metrics';
import { setTimeout } from 'k6/timers';
import { practiceResult } from '../../test/fixtures/practice-result.ts';
import { batch, request } from './api.ts';
import { between, myToken, pace, pick, think } from './config.ts';
import { SocketIO } from './socketio.ts';

const leaderboard = (submode: number) => ({
  method: 'GET' as const,
  path: `/result/leaderboard?mode=TIME&submode=${submode}&language=english`,
  name: 'GET /result/leaderboard',
});

/**
 * A signed-in typist: opens practice, does a few timed tests (saving each
 * result), then glances at their stats or the leaderboard.
 */
export function typist() {
  const token = myToken();
  const get = (path: string, name = `GET ${path}`) => ({
    method: 'GET' as const,
    path,
    name,
    token,
  });

  batch([
    get('/user/me'),
    get('/configuration/me'),
    get('/notification/unread-count'),
    get('/stats/me/today'),
    get('/stats/me/keys'),
    get('/result/me/bests'),
  ]);

  // About a third start with today's daily challenge (a words test of the
  // day's text; the first run each day is the one that ranks).
  if (Math.random() < 0.3) {
    const daily = request<{ id: string; words: number }>(
      get('/daily/today?language=english', 'GET /daily/today'),
    );
    if (daily) {
      const wpm = Math.round(between(35, 120));
      const duration = Math.round((daily.words / wpm) * 60_000);
      think(duration / 1000 + between(3, 10));
      request({
        method: 'POST',
        path: '/result',
        name: 'POST /result (daily)',
        token,
        body: practiceResult({
          kind: 'daily',
          dailyId: daily.id,
          mode: 'WORDS',
          submode: daily.words,
          duration,
          wpm,
        }),
      });
    }
  }

  const rounds = Math.floor(between(2, 6));
  for (let i = 0; i < rounds; i++) {
    const seconds = pick([15, 30, 30, 30, 60]);
    // Typing the test, plus a moment reading the result before the next.
    think(seconds + between(3, 10));
    request({
      method: 'POST',
      path: '/result',
      name: 'POST /result',
      token,
      body: practiceResult({
        wpm: Math.round(between(35, 120)),
        submode: seconds,
      }),
    });
    batch([get('/stats/me/today'), get('/user/me')]);
  }

  // Afterwards: their progress, or how they rank.
  if (Math.random() < 0.5) {
    batch([
      get('/dashboard/me'),
      get('/dashboard/me/history'),
      get('/user/me/badge-progress'),
    ]);
  } else {
    batch([
      { ...leaderboard(30), token },
      get('/daily/today?language=english', 'GET /daily/today'),
    ]);
  }
  think(between(5, 20));
}

/**
 * Someone not signed in browsing: the public pages read the leaderboard,
 * today's daily challenge, the races pulse and the open races.
 */
export function visitor() {
  const page = pick(['landing', 'leaderboard', 'races', 'daily']);
  switch (page) {
    case 'landing':
      batch([
        { method: 'GET', path: '/stats/public', name: 'GET /stats/public' },
        {
          method: 'GET',
          path: '/daily/today?language=english',
          name: 'GET /daily/today',
        },
      ]);
      break;
    case 'leaderboard':
      batch([
        leaderboard(pick([15, 30, 60])),
        {
          method: 'GET',
          path: '/result/leaderboard/summary',
          name: 'GET /result/leaderboard/summary',
        },
      ]);
      break;
    case 'races':
      batch([
        { method: 'GET', path: '/race/pulse', name: 'GET /race/pulse' },
        { method: 'GET', path: '/race', name: 'GET /race' },
      ]);
      break;
    case 'daily': {
      const today = request<{ id: string }>({
        method: 'GET',
        path: '/daily/today?language=english',
        name: 'GET /daily/today',
      });
      if (today) {
        request({
          method: 'GET',
          path: `/daily/${today.id}/board`,
          name: 'GET /daily/:id/board',
        });
      }
      break;
    }
  }
}

/** Races that ran from lobby to results for this racer. */
export const raceCompleted = new Rate('race_completed');
/** Pressing Quick race until the race text arrives (fill + countdown). */
export const raceWait = new Trend('race_wait', true);

type RaceState = {
  id: string;
  status: 'WAITING' | 'COUNTDOWN' | 'RUNNING' | 'FINISHED' | string;
  text: string;
  startTime?: string;
};

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * A signed-in racer: presses Quick race, waits in the lobby, types the text
 * at a human speed while reporting progress a few times a second, finishes
 * and waits for the results.
 */
export async function racer() {
  const token = myToken();
  const pressed = Date.now();
  const lobby = request<RaceState>({
    method: 'POST',
    path: '/race/quick',
    name: 'POST /race/quick',
    token,
    body: {},
  });
  if (!lobby) return raceCompleted.add(false);

  let socket: SocketIO;
  try {
    socket = await SocketIO.connect('/race', token);
  } catch {
    return raceCompleted.add(false);
  }

  try {
    // Quick lobbies fill for up to ~10 s, then count down for 5 s.
    const started = socket.waitFor<RaceState>(
      'race:state',
      s => s.status === 'RUNNING' && !!s.text,
      40_000,
    );
    const watched = await socket.emit<RaceState>('race:watch', {
      raceId: lobby.id,
    });
    if (!watched.ok) return raceCompleted.add(false);
    const race =
      watched.data.status === 'RUNNING' && watched.data.text
        ? watched.data
        : await started;
    raceWait.add(Date.now() - pressed);

    // Type at 50–100 wpm, reporting the caret every ~250 ms like the site.
    const text = race.text;
    const charsPerMs = (between(50, 100) * 5) / 60_000;
    const begin = Date.now();
    let position = 0;
    while (position < text.length) {
      await pause(250);
      position = Math.min(
        text.length,
        Math.floor((Date.now() - begin) * charsPerMs),
      );
      void socket.emit('race:progress', { raceId: race.id, position });
    }

    const finished = socket.waitFor<RaceState>(
      'race:state',
      s => s.status === 'FINISHED',
      // Others (and ghosts) may still be typing; the race has a deadline.
      120_000,
    );
    const crossed = await socket.emit('race:finish', {
      raceId: race.id,
      typedText: text,
      mistakes: Math.floor(between(0, 6)),
      elapsedMs: Date.now() - begin,
    });
    if (!crossed.ok) return raceCompleted.add(false);
    await finished;
    raceCompleted.add(true);
  } catch {
    raceCompleted.add(false);
  } finally {
    socket.close();
  }
  // Looking at the results before racing again.
  await pause(between(3_000, 10_000) * pace());
}
