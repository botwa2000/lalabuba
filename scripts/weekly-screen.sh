#!/usr/bin/env bash
# Weekly re-screen of every published picture with the current moderation
# (scripts/screen-library.js, report only) and a summary email to info@.
# Host cron, Sundays 02:30 UTC (clear of the 00:00 daily-word and 04:00 topup jobs):
#   30 2 * * 0 bash /opt/lalabuba/scripts/weekly-screen.sh >> /var/log/lalabuba-screen.log 2>&1
# One run per picture per week: each week is a fresh draw, so a verdict that
# flips run-to-run is still caught over time. Nothing is moved automatically.
set -euo pipefail
C=$(docker ps -q -f name=lalabuba-prod_app | head -1)
[ -n "$C" ] || { echo "$(date -u +%FT%TZ) no prod app container"; exit 1; }
echo "$(date -u +%FT%TZ) weekly screen start"
# Exit 2 = some pictures not screened (model outage); the email says so.
docker exec -w /app "$C" /app/docker-entrypoint.sh node scripts/screen-library.js --runs 1 --concurrency 2 --budget 1 --ledger --email || true
echo "$(date -u +%FT%TZ) weekly screen done"
