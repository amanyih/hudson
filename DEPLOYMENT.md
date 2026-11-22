# Hudson deployment runbook

Hudson runs on Node 22 with pnpm 10.15.0 and PostgreSQL. Configure the environment from `.env.example`, then run database migrations and seed badge definitions before serving traffic.

## Required release checks

```sh
pnpm install --frozen-lockfile
pnpm exec prisma generate
pnpm run lint
pnpm run typecheck
pnpm test --runInBand
pnpm run build
docker build -f Dockerfile -t hudson-local-ci .
```

## Database operations

```sh
pnpm exec prisma migrate deploy
pnpm exec prisma db seed
```

Create new migrations from development schema changes with `pnpm exec prisma migrate dev --name <name>`. Do not reset shared or production databases automatically.

## Runtime

The container runs `prisma migrate deploy`, seeds badge definitions idempotently, then starts `node dist/main`. Configure `DATABASE_URL`, Better Auth JWT issuer/audience/JWKS settings, CORS origins, and the public port at runtime.

## Backup and restore

Back up PostgreSQL before deploying schema changes:

```sh
pg_dump "$DATABASE_URL" --format=custom --file=hudson-$(date +%Y%m%d%H%M%S).dump
```

Restore into an empty database with:

```sh
pg_restore --dbname "$DATABASE_URL" --clean --if-exists hudson-<timestamp>.dump
```
