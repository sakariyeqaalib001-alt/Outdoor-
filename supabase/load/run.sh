#!/usr/bin/env bash
# Phase 20 P20-5 load test (T-74): three measurements on the THROW-AWAY CI database (see .github/workflows/load-test.yml).
#   1. Alone      — each action 8 times by one person: the true speed of each screen.
#   2. Month-end  — 50 people, a steady realistic-but-busy pace (pgbench --rate): about one sale a second (≈ 8× the
#                   expected month-end peak), Team Leaders approving, managers on dashboards and reports.
#   3. Stress     — 50 people firing without pause (no pacing): for information, shows the limits of a 4-core machine.
# Each line is written as a notice ("count · p50 · p95 · max", milliseconds) and into the job summary.
set -uo pipefail
cd "$(dirname "$0")/bench"
DB="${DB:?}"
PGBENCH=$(ls /usr/lib/postgresql/*/bin/pgbench 2>/dev/null | sort -V | tail -1)
if [ -z "$PGBENCH" ]; then
  sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client postgresql-contrib >/dev/null
  PGBENCH=$(ls /usr/lib/postgresql/*/bin/pgbench 2>/dev/null | sort -V | tail -1)
fi
FILES=(01_sale.sql 02_approve.sql 03_dashboard.sql 04_trend.sql 05_sales_list.sql 06_approvals.sql 07_report.sql 08_follow_up.sql 09_every_customer.sql)
NAMES=("Agent submits a sale" "Team Leader approves with a router" "Sales Overview figures" "12-month trend" "Team's sales list"
       "Approvals list" "Sales report (year)" "Follow-up due list" "Every Customer (year)")
# Realistic weights: many sales and approvals, few year reports.
WEIGHTS=(20 8 4 2 4 4 1 2 1)
STATUS=0

SHORT=("sale" "approve" "overview" "trend" "sales list" "approvals" "report" "follow-up" "every customer")
LINE=""
stats() { # $1 = file of latencies in ms (one per line), $2 = label, $3 = short name — adds "name p50/p95" to LINE
  sort -n "$1" -o "$1"
  local n p50 p95 max
  n=$(wc -l < "$1")
  if [ "$n" -eq 0 ]; then LINE="$LINE · $3 -"; return; fi
  p50=$(awk -v n="$n" 'NR == int(n * 0.50 + 0.999) { printf "%.0f", $1 }' "$1")
  p95=$(awk -v n="$n" 'NR == int(n * 0.95 + 0.999) { printf "%.0f", $1 }' "$1")
  max=$(tail -1 "$1" | awk '{ printf "%.0f", $1 }')
  echo "| $2 | $n | $p50 | $p95 | $max |" >> "$GITHUB_STEP_SUMMARY"
  LINE="$LINE · $3 $p50/$p95"
}

header() {
  { echo; echo "### $1"; echo; echo "| Action | Count | p50 ms | p95 ms | Max ms |"; echo "|---|---|---|---|---|"; } >> "$GITHUB_STEP_SUMMARY"
}

# 1. Alone
LINE=""
header "1. Alone (one person, 8 times each)"
for i in "${!FILES[@]}"; do
  rm -f alone.*
  "$PGBENCH" -n -c 1 -t 8 -l --log-prefix=alone -f "${FILES[$i]}" "$DB" > alone.out 2>&1 || { STATUS=1; tail -5 alone.out; }
  cat alone.* 2>/dev/null | awk '$1 ~ /^[0-9]+$/ { print $3 / 1000 }' > lat.txt
  stats lat.txt "Alone: ${NAMES[$i]}" "${SHORT[$i]}"
done
echo "::notice title=Alone (p50/p95 ms, one person)::${LINE# · }"

run_mix() { # $1 = label, $2 = extra pgbench options, $3 = seconds
  local args=() i
  for i in "${!FILES[@]}"; do args+=(-f "${FILES[$i]}@${WEIGHTS[$i]}"); done
  rm -f mix.*
  local before after sold
  before=$(psql "$DB" -Atc "select count(*) filter (where status = 'approved') from public.sales")
  sold=$(psql "$DB" -Atc "select count(*) from public.sales where customer_name = 'Rush Customer'")
  # shellcheck disable=SC2086
  "$PGBENCH" -n -c 50 -j 4 -T "$3" $2 -l --log-prefix=mix "${args[@]}" "$DB" > mix.out 2>&1
  local code=$?
  tail -25 mix.out
  [ "$code" -ne 0 ] && { STATUS=1; echo "::error title=$1 pgbench::$(grep -iE 'error|abort|fatal' mix.out | head -3 | tr '\n' ' ' | cut -c1-500)"; }
  after=$(psql "$DB" -Atc "select count(*) filter (where status = 'approved') from public.sales")
  local sold2 tps aborted
  sold2=$(psql "$DB" -Atc "select count(*) from public.sales where customer_name = 'Rush Customer'")
  tps=$(grep -m1 -oE "tps = [0-9.]+" mix.out || echo "tps = ?")
  aborted=$(grep -ci "aborted" mix.out || true)
  [ "$aborted" -ne 0 ] && STATUS=1
  echo "::notice title=$1::50 people for $3 s · $tps · sales submitted $((sold2 - sold)) · approved $((after - before)) · aborted clients $aborted"
  header "$1 — 50 people, $3 s, $tps, $((sold2 - sold)) sales, $((after - before)) approvals"
  cat mix.* | awk '$1 ~ /^[0-9]+$/' > mix.log
  LINE=""
  for i in "${!FILES[@]}"; do
    # time the person waited = run time + any time spent queued behind the pace (schedule lag, 7th field)
    awk -v s="$i" '$4 == s { print ($3 + ($7 ~ /^[0-9]+$/ ? $7 : 0)) / 1000 }' mix.log > lat.txt
    stats lat.txt "$1: ${NAMES[$i]}" "${SHORT[$i]}"
  done
  echo "::notice title=$1 (p50/p95 ms)::${LINE# · }"
}

# 2. Month-end (paced: 2.3 actions a second in total ≈ 1 sale a second)
run_mix "Month-end" "--rate=2.3" 180
# 3. Stress (no pacing)
run_mix "Stress" "" 120

# The rules held?
dupes=$(psql "$DB" -Atc "select count(*) from (select value from public.customer_identifiers where released_at is null group by kind, value having count(*) > 1) x")
negative=$(psql "$DB" -Atc "select count(*) from (select location_id, item_id from (select to_location_id location_id, item_id, quantity qty from public.stock_movements where to_location_id is not null union all select from_location_id, item_id, -quantity from public.stock_movements where from_location_id is not null) m group by 1, 2 having sum(qty) < 0) x")
echo "::notice title=Rules after the rush::duplicate phone/Index $dupes · negative stock $negative"
[ "$dupes" -ne 0 ] || [ "$negative" -ne 0 ] && STATUS=1
exit $STATUS
