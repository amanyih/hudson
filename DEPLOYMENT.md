# Hudson deployment runbook

Hudson runs on Node 22 with PostgreSQL. It is normally deployed together with the
web app; the workspace `compose.yml` runs the whole stack.

## Container

```sh
docker build -t hudson .
docker run -p 5000:5000 \
  -e DATABASE_URL=postgresql://... \
  -e BETTER_AUTH_JWKS_URL=https://<web-app>/api/auth/jwks \
  -e BETTER_AUTH_JWT_ISSUER=https://<web-app> \
  -e CORS_ORIGINS=https://<web-app> \
  hudson
```

On start the container applies pending Prisma migrations (`prisma migrate deploy`),
syncs badge definitions, and serves on `PORT` (default 5000). It runs as the
unprivileged `node` user.

Health probes (public, never rate limited, not access-logged):

- `GET /api/health/live`: the process is serving. Use it for restarts (the
  image's `HEALTHCHECK` uses it).
- `GET /api/health/ready`: 503 while the database is unreachable. Route traffic
  on it. It also reports whether the site's signing keys are reachable
  (`checks.signingKeys`), without failing on it. `GET /api/health` is the same.

## Logs

One JSON object per line on stdout (pretty-printed when `NODE_ENV=development`),
at `LOG_LEVEL` (default `info`). Every request gets an id: the caller's
`x-request-id` when it is safe, otherwise a UUID. The id is echoed in the
`x-request-id` response header and in error bodies (`requestId`), and every line
written while handling the request carries it as `requestId`. The access line
also has `req`, `res.statusCode`, `responseTime` and `userId`. Server errors are
logged once at `error` with their stack. Rejected sign-ins and rate limits are
logged at `warn`, and other client errors and socket connects at `debug`.
Emails, tokens, cookies and headers are never logged.

## Required release checks

```sh
pnpm install --frozen-lockfile
pnpm exec prisma generate
pnpm run lint
pnpm run typecheck
pnpm test --runInBand
pnpm test:e2e   # needs Postgres; uses the hudson_test database from test/e2e.env
pnpm run build
docker build -t hudson-local-ci .
```

## Runtime configuration

- **Required:** `DATABASE_URL`, `BETTER_AUTH_JWKS_URL`.
- **Usually:** `BETTER_AUTH_JWT_ISSUER`, `BETTER_AUTH_JWT_AUDIENCE` (default
  `hudson`), `CORS_ORIGINS` (comma-separated), `PORT`.
- **Hardening:** `RATE_LIMIT_PER_MINUTE` (per IP, default 300); set
  `TRUST_PROXY=1` behind a reverse proxy so limits use the real client IP. Security
  headers come from helmet.
- **Races:** optional `RACE_*` variables tune timing (see `.env.example`).

Races are coordinated in memory by a single Hudson instance (timers, live progress,
presence). Run one instance, or add a shared adapter (e.g. Redis) before scaling
out. In-flight races are recovered on restart.

## Reverse proxy

`nginx.conf` is an example single-host setup: the web app at `/` (including
`/api/auth`), Hudson at `/api` and `/socket.io` with WebSocket upgrade. Build the
web app with `NEXT_PUBLIC_BACKEND_URL=https://<host>/api` in that case.

## Database operations

Create migrations from schema changes with
`pnpm exec prisma migrate dev --name <name>`. Do not reset shared or production
databases automatically.

Back up PostgreSQL before deploying schema changes:

```sh
pg_dump "$DATABASE_URL" --format=custom --file=hudson-$(date +%Y%m%d%H%M%S).dump
```

Restore into an empty database with:

```sh
pg_restore --dbname "$DATABASE_URL" --clean --if-exists hudson-<timestamp>.dump
```
