# Load tests

[k6](https://grafana.com/docs/k6/) scripts that put Hudson under realistic
traffic: signed-in typists doing practice rounds and the daily challenge,
racers in quick races over the `/race` socket, and anonymous visitors reading
public pages.

The scripts live here because they track the API. They are not part of
`pnpm test` or CI: load runs are slow, and their numbers depend on the
machine.

## Run

Needs Docker and Node (for minting tokens). From `hudson/`:

```sh
pnpm load smoke     # every journey once, ~2 min: run this first
pnpm load seed      # once per fresh stack: ~20k results of history, ~10 min
pnpm load load      # the expected busy hour, ~15 min
pnpm load stress    # step up to 4× until it breaks, ~25 min
pnpm load spike     # sudden 5× rush and recovery, ~10 min
pnpm load soak      # normal traffic for SOAK_HOURS (default 2)
pnpm load down      # stop the stack (keeps the data)
pnpm load reset     # stop it and delete the data
```

Each run builds the current code into a production container, brings up the
stack in [`compose.yml`](compose.yml) and runs the scenario. It exits non-zero
if a target is missed. Extra arguments go to `k6 run`, e.g.
`pnpm load load --duration 5m`.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `USERS` | 100 | Signed-in people at once at 1× (¾ typing, ¼ racing) |
| `VISITS` | 10 | Anonymous page views a second at 1× |
| `SOAK_HOURS` | 2 | Length of the soak |
| `SEED_USERS` / `SEED_RESULTS` / `SEED_VUS` | 1000 / 20 / 40 | Seed size and parallelism |
| `HUDSON_CPUS` / `HUDSON_MEMORY` | 1 / 1g | Hudson's budget (match production) |
| `DB_CPUS` / `DB_MEMORY` | 2 / 1g | Postgres's budget |
| `DB_POOL` | Prisma's default | `connection_limit` for Hudson's pool |
| `TOKENS` | 5000 | Load users minted (must be ≥ VUs in a run) |

For example: `USERS=400 VISITS=40 HUDSON_CPUS=2 pnpm load stress`.

## How it works

- **Auth.** [`mint-tokens.mjs`](mint-tokens.mjs) makes a throwaway key pair
  and 24-hour JWTs shaped like Better Auth's, for `load-user-1…n`, all with
  verified emails. The stack serves the public key as the JWKS, so only this
  Hudson trusts the tokens. tmcqueen isn't involved, so its timings don't mix
  into Hudson's. The key and tokens stay in `load/.run/`, which git ignores.
  Never point a real deployment at that JWKS.
- **Rate limits.** Every virtual user comes from one IP, so the per-IP limit
  is lifted in this stack. The per-user result limit stays on (20 a minute),
  because real pacing never reaches it. The seed lifts it only while it runs.
- **Plausible data.** Results come from `test/fixtures/practice-result.ts`,
  the same builder the integration tests use, so they pass Hudson's
  plausibility checks. Racers type at 50–100 wpm and report their caret every
  250 ms, like the site does.
- **Traffic model.** Typists and racers are sessions with human pauses
  (closed model). Visitors arrive at a fixed rate whether or not Hudson keeps
  up (open model), so slowness shows up as latency, not as quietly lower load.
- **Sockets.** k6 has WebSockets but no Socket.IO client, so
  [`lib/socketio.ts`](lib/socketio.ts) speaks the small part of the protocol
  Hudson uses: connect with auth, events, acks and heartbeats.
- **Requests are grouped by route** (`GET /race/:id`), so ids in URLs don't
  create a metric per request.

## Targets

Defined once, in [`lib/workload.ts`](lib/workload.ts):

| Metric | Target |
|---|---|
| Failed requests | < 1% (the run stops early above 10%) |
| Reads, p95 / p99 | < 300 ms / < 1 s |
| Writes, p95 / p99 | < 500 ms / < 1.5 s |
| Checks passed | > 99% |
| Socket acks, p95 | < 250 ms |
| Socket connections refused | 0 |
| Races finished with results | > 95% |
| Dropped iterations | 0 (above 0, the load generator fell behind) |

`stress` and `spike` are expected to miss targets: what you want from them is
the level at which latency or errors turned, and whether Hudson recovered.

## Reading the results

Each run writes `load/.run/reports/<test>-<time>.html`, a k6 dashboard you can
open in a browser, plus a `.json` summary. To see where the time went:

```sh
docker stats hudson-load-hudson-1 hudson-load-db-1   # CPU and memory while it runs

# Slowest queries in total (reset the stats before a run to see only that run).
docker exec hudson-load-db-1 psql -U load -d hudson -c "
  select round(total_exec_time) total_ms, calls, round(mean_exec_time::numeric, 2) mean_ms,
         left(regexp_replace(query, '\s+', ' ', 'g'), 120) query
  from pg_stat_statements order by total_exec_time desc limit 15"
docker exec hudson-load-db-1 psql -U load -d hudson -c "select pg_stat_statements_reset()"
```

Compare runs only when they used the same settings and seed. Keep the reports
you want to compare (`load/.run` is local only).

## Testing elsewhere

- **Machine.** k6 and Hudson share this machine, and Hudson is capped at
  `HUDSON_CPUS` so k6 keeps headroom. For numbers you'll make decisions on, run
  k6 from a different machine than the server.
- **Staging.** To test a staging deployment, it has to trust the load tokens:
  set its `BETTER_AUTH_JWKS_URL` to a server that serves
  `load/.run/jwks.json`, with matching issuer (`http://load.test`) and
  audience (`hudson`), and set `RATE_LIMIT_PER_MINUTE` high. Then run
  `BASE_URL=https://staging.example k6 run scenarios/load.ts` from a machine
  with k6 installed.
- **Production.** Don't, unless the run is planned and announced. Load users
  create real rows, and the tokens would need production to trust a test key.

## Files

```
compose.yml        Postgres + JWKS server + Hudson (production build) + k6
run.sh             what `pnpm load` runs
mint-tokens.mjs    key pair, JWKS and tokens → .run/
db-init/           enables pg_stat_statements
lib/config.ts      base URL, tokens, pacing
lib/api.ts         HTTP calls with route names and checks
lib/socketio.ts    minimal Socket.IO client
lib/journeys.ts    typist, visitor, racer
lib/workload.ts    traffic mix, test shapes, targets
scenarios/*.ts     smoke, load, stress, spike, soak, seed
```

The scripts are TypeScript, which k6 runs as-is. `pnpm load:typecheck`
checks them, and CI runs it too.
