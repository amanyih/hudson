# Hudson

The game API behind **Typing McQueen**: practice results, leaderboards, badges/XP,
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
| `pnpm test` | Unit tests |
| `pnpm test:e2e` | End-to-end tests against a real `hudson_test` database (created automatically; see `test/e2e.env`). Uses a local signing key instead of the web app's JWKS and real Socket.IO clients. |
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
| Health | `GET /health` (public) |
| Me | `GET /user/me`, `DELETE /user/me`, `GET /user/search?q=`, `GET /user/:id` (public profile) |
| Profile & settings | `GET/PATCH /user-data/me`, `GET/PATCH/DELETE /configuration/me` |
| Practice | `POST /result`, `GET /result/me`, `GET /result/me/bests`, `GET/DELETE /result/:id` (owner), `GET /result/leaderboard` (public) |
| Races | `POST /race`, `GET /race`, `GET /race/:id`, `GET /race/:id/messages`, `DELETE /race/:id` (host cancels), `GET /race/results/me`, `GET /race/leaderboard` (public) |
| Other | `GET /badge` (public), `GET /stats/public` (public), `GET /notification`, `GET /notification/unread-count`, `PATCH /notification/:id/read`, `PATCH /notification/read-all` |

### Sockets

Connect with `io("<origin>/race", { transports: ["websocket"], auth: { token } })`.
Every client event is validated and acknowledged with `{ ok, data | error }`.

- Client → server: `race:join`, `race:leave`, `race:start`, `race:progress`
  `{ raceId, position }`, `race:finish` `{ raceId, typedText }`, `race:message`.
- Server → room: `race:state` (full snapshot), `race:progress`, `race:message`.

Races are server-authoritative: WAITING → COUNTDOWN → RUNNING → FINISHED (or
CANCELLED). The server times every finish, scores the submitted text itself,
rejects implausible speeds, skips racers who disconnect, and ends races at a
deadline. `/notifications` pushes `notification:changed` to a user's open tabs.

## Architecture notes

- **Stats, XP and badges** are derived from stored results by `ProgressService`, so
  they can be recomputed at any time and never drift. Badge definitions live in
  `src/badge/badge.definitions.ts` and are synced on boot.
- **Single instance:** race timers, live progress and presence are in memory. Run
  one Hudson instance, or add a shared Socket.IO adapter (e.g. Redis) before scaling
  out. In-flight races are recovered after a restart.
- Deployment, backups and the container image: see [DEPLOYMENT.md](DEPLOYMENT.md).
