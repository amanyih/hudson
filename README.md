# Hudson

The game API behind **Keys** (live races are branded **Typing McQueen**): practice results, leaderboards, badges/XP,
notifications, and real-time multiplayer races. NestJS 10 · Prisma · PostgreSQL ·
Socket.IO.

Hudson never handles passwords. Users sign in on the web app
([tmcqueen](../tmcqueen)) with Better Auth, which issues short-lived JWTs; Hudson
verifies them against the web app's JWKS and provisions a game profile on first
use.

## Quick start (local dev)

Prerequisites: Node 22+, pnpm 10 (`corepack enable`), Docker.

```sh
# from the workspace root: Postgres ×2 + Mailpit
docker compose up -d hudson-db tmcqueen-db mailpit

cd hudson
cp .env.example .env
pnpm install
pnpm exec prisma migrate deploy
pnpm start:dev            # http://localhost:5000/api
```

Run the web app too (see its README) — Hudson needs its JWKS endpoint to
authenticate anyone.

## Scripts

| Command | What it does |
|---|---|
| `pnpm start:dev` | Watch mode |
| `pnpm build` / `pnpm start:prod` | Compile to `dist/` and run |
| `pnpm lint` / `pnpm typecheck` | ESLint + Prettier / `tsc` |
| `pnpm test` / `pnpm test:unit` | Unit tests (`test/unit/<module>`) |
| `pnpm test:integration` | Integration tests (`test/integration/<module>/<feature>.spec.ts`) against a throwaway Postgres that Testcontainers starts (Docker required; no local database needed). Real HTTP and Socket.IO clients, a local signing key instead of the web app's JWKS. |
| `pnpm test:all` / `pnpm test:coverage` | Both, in order; coverage fails below the thresholds in `vitest.config.mts` |
| `pnpm load smoke\|seed\|load\|stress\|spike\|soak` | Load tests with k6 against a production build in Docker; see [`load/README.md`](load/README.md) |
| `pnpm exec prisma migrate dev --name <name>` | Create a migration after editing `prisma/schema.prisma` |

## Configuration

See `.env.example`. Required: `DATABASE_URL`, `BETTER_AUTH_JWKS_URL`. Usually also
`BETTER_AUTH_JWT_ISSUER` (the web app's URL), `BETTER_AUTH_JWT_AUDIENCE` (`hudson`),
`CORS_ORIGINS`, `PORT`. Optional: `RATE_LIMIT_PER_MINUTE` (default 300 per IP),
`TRUST_PROXY`, and `RACE_*` timing knobs.

## API overview

All HTTP routes live under `/api`, return `{ success, statusCode, data }`, and
require `Authorization: Bearer <jwt>` unless marked public.

| Area | Routes |
|---|---|
| Health | `GET /health/live`, `GET /health/ready` (`GET /health` = ready; public) |
| Me | `GET /user/me`, `DELETE /user/me`, `PATCH /user/me/username`, `GET /user/username-available?u=`, `GET /user/invite-search?q=` (friends + exact username only), `GET /user/:idOrUsername` (public profile) |
| Friends | `GET /friend`, `GET /friend/with/:userId`, `POST /friend/request` `{ username }`, `POST /friend/:id/accept`, `DELETE /friend/:id` |
| Profile & settings | `GET/PATCH /user-data/me`, `GET/PATCH/DELETE /configuration/me` |
| Practice | `POST /result` (with per-key and letter-pair stats; `kind`: free, adaptive, drill, lesson, text), `GET /result/me`, `GET /result/me/bests`, `GET/DELETE /result/:id` (owner), `GET /result/leaderboard` and `GET /result/leaderboard/summary` (public; free and adaptive tests only) |
| Typing data | `GET /stats/me/keys`, `GET /stats/me/bigrams`, `GET /stats/me/weakness`, `POST /stats/me/merge` (guest stats on sign-in), `GET/PUT /stats/me/lessons`, `GET /stats/me/today` |
| Dashboard | `GET /dashboard/me`, `GET /dashboard/me/history`, `GET /dashboard/me/races` (owner only), `GET /dashboard/user/:handle` (public: headline numbers only, no per-key data or history) |
| Races | `POST /race` (all fields optional; `template` or `winRule` + `minAccuracy`), `GET /race?q=&status=&language=&template=&winRule=&minWords=&maxWords=` (public), `GET /race/pulse` (public: live counts, races and fastest today, latest winners), `GET /race/:id`, `PATCH /race/:id` (host, lobby settings), `POST /race/:id/invite`, `POST /race/:id/rematch` (host only), `GET /race/:id/messages`, `DELETE /race/:id` (host cancels), `GET /race/results/me` |
| Other | `GET /badge` (public), `GET /stats/public` (public), `GET /notification`, `GET /notification/unread-count`, `PATCH /notification/:id/read`, `PATCH /notification/read-all` |

### Sockets

Connect with `io("<origin>/race", { transports: ["websocket"], auth: { token } })`.
Every client event is validated and acknowledged with `{ ok, data | error }`.

- Client → server: `race:watch` (subscribe without joining), `race:join`,
  `race:leave`, `race:start`, `race:progress` `{ raceId, position }`,
  `race:finish` `{ raceId, typedText, mistakes }`, `race:message`.
- Server → room: `race:state` (full snapshot), `race:progress`, `race:message`.

Races are server-authoritative: WAITING → COUNTDOWN → RUNNING → FINISHED (or
CANCELLED). The server times every finish, requires the submitted text to match
exactly (racers fix every mistake; `mistakes` only lowers accuracy), rejects
implausible speeds, skips racers who disconnect, and ends races at a deadline.
Finishers get their place live; the final ranking follows the race's win rule
(`src/race/race-scoring.ts`): balanced score (net wpm × accuracy²), first past
the post at a minimum accuracy, precision, or pure speed. Templates live in
`src/race/race-templates.ts` (mirrored in the web app and checked by its unit
tests). Everyone is notified of where they placed.
Lobbies nobody starts within two hours drop out of lists. `/notifications` pushes `notification:changed` to a user's open tabs.

## Architecture notes

- **Stats, XP and badges** are derived from stored results by `ProgressService`, so
  they can be recomputed at any time and never drift. The 50+ badge definitions
  and their rules live in `src/badge/badge.definitions.ts` and are synced on boot.
- **Usernames** are generated on first sign-in (unique, lowercase) and can be
  changed; invite search never lists strangers.
- **Single instance:** race timers, live progress and presence are in memory. Run
  one Hudson instance, or add a shared Socket.IO adapter (e.g. Redis) before scaling
  out. In-flight races are recovered after a restart.
- Deployment, backups and the container image: see [DEPLOYMENT.md](DEPLOYMENT.md).

## Tests

Vitest with SWC. Layout:

- `test/unit/<module>/` — pure logic (scoring, plausibility, streaks, usernames…)
- `test/integration/<module>/<feature>.spec.ts` — every route and socket event:
  the happy path, validation, authentication and ownership, edge cases and
  side effects (badges, XP, notifications, streaks)
- `test/support/` — the app harness (`setUpApp()` boots Nest once per file
  and empties the database before each test), signing keys, socket helpers
- `test/factories/` — `createUser`, `saveResult`, `makeFriends`, `createRace`…
- `test/fixtures/` — payloads (a practice result whose numbers add up)
- `test/setup/` — the Postgres container, migrated once as a template and
  cloned per worker so files run in parallel

```ts
describe('GET /api/result/me', () => {
  const app = setUpApp();

  it('lists your results, newest first', async () => {
    const user = await createUser(app());
    await saveResults(app(), user, [40, 50, 60]);
    const list = (await app().http().get('/api/result/me').set(user.auth)).body.data;
    expect(list.map(r => r.wpm)).toEqual([60, 50, 40]);
  });
});
```
