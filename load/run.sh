#!/usr/bin/env bash
# Runs a load test against the load stack (load/compose.yml).
#
#   load/run.sh smoke|load|stress|spike|soak [extra k6 args]
#   load/run.sh seed      # fill the database first (once per fresh stack)
#   load/run.sh down      # stop the stack (keeps the data)
#   load/run.sh reset     # stop it and delete the data
#
# Settings come from the environment, e.g. USERS=300 VISITS=30 load/run.sh load
# (see load/README.md). Reports land in load/.run/reports/.
set -euo pipefail

cd "$(dirname "$0")"
compose() { docker compose -f compose.yml "$@"; }

test="${1:-}"
shift || true

case "$test" in
  down) compose down; exit ;;
  reset) compose down -v; exit ;;
  smoke | load | stress | spike | soak | seed) ;;
  *)
    sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
    exit 64
    ;;
esac

# Fresh tokens when there are none, or they are half a day old (they last 24 h).
if [[ ! -f .run/tokens.json ]] || [[ -n "$(find .run/tokens.json -mmin +720)" ]]; then
  node mint-tokens.mjs --users "${TOKENS:-5000}" --hours 24
fi

if [[ "$test" == seed ]]; then
  # Seeding saves results much faster than a person could: lift the per-user
  # limit while it runs, and put it back afterwards whatever happens.
  RESULT_RATE_LIMIT_PER_MINUTE=1000000 compose up -d --build --wait hudson
  trap 'compose up -d --wait hudson' EXIT
else
  compose up -d --build --wait hudson
fi

stamp="$(date +%Y%m%d-%H%M%S)"
compose run --rm \
  -e USERS -e VISITS -e SOAK_HOURS -e STACK \
  -e SEED_USERS -e SEED_RESULTS -e SEED_VUS \
  -e K6_WEB_DASHBOARD=true \
  -e K6_WEB_DASHBOARD_EXPORT="/reports/$test-$stamp.html" \
  k6 run --summary-export "/reports/$test-$stamp.json" "scenarios/$test.ts" "$@"
