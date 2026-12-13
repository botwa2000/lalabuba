#!/usr/bin/env bash
# Local one-command deploy for Lalabuba (Hetzner).
#   ./scripts/deploy.sh push [msg]   commit + push the current branch
#   ./scripts/deploy.sh dev          deploy dev branch -> dev.lalabuba.com
#   ./scripts/deploy.sh prod         deploy origin/main -> lalabuba.com (confirm; must be on main, in sync)
#   ./scripts/deploy.sh logs [dev|prod]
# Credentials come from .secrets (gitignored). See .secrets.example.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
[ -f "$ROOT/.secrets" ] && . "$ROOT/.secrets"
: "${HETZNER_HOST:?set HETZNER_HOST in .secrets}"
: "${HETZNER_USER:?set HETZNER_USER in .secrets}"
: "${HETZNER_SSH_KEY:?set HETZNER_SSH_KEY in .secrets}"
SK="${HETZNER_SSH_KEY/#\~/$HOME}"
SSH="ssh -i $SK -o StrictHostKeyChecking=accept-new ${HETZNER_USER}@${HETZNER_HOST}"

# Prod is deployed only from main, and the local folder must still be on main
# when the deploy ends. Aborts (exit 1) otherwise; never switches branch itself.
require_main() {
  local br; br="$(git -C "$ROOT" branch --show-current)"
  [ "$br" = "main" ] || { echo "ABORT ($1 deploy): local folder is on '${br:-detached HEAD}', not main. Nothing was switched; check out main yourself."; exit 1; }
}

case "${1:-}" in
  push)
    msg="${2:-update $(date +%F\ %H:%M)}"
    git -C "$ROOT" add -A
    git -C "$ROOT" diff --cached --quiet || git -C "$ROOT" commit -m "$msg"
    git -C "$ROOT" push origin "$(git -C "$ROOT" branch --show-current)"
    ;;
  dev)
    $SSH "bash /opt/lalabuba-dev/scripts/remote-deploy.sh dev"
    ;;
  prod)
    # Prod deploys origin/main exactly as it is. This script never checks out,
    # merges, stashes or resets anything locally: it used to run
    # `checkout main; merge dev; push; checkout dev`, which left the folder on a
    # stale dev branch after every prod deploy (and could merge old dev into main).
    require_main "before"
    git -C "$ROOT" fetch -q origin main
    [ "$(git -C "$ROOT" rev-parse HEAD)" = "$(git -C "$ROOT" rev-parse origin/main)" ] || {
      echo "ABORT: local main ($(git -C "$ROOT" rev-parse --short HEAD)) is not origin/main ($(git -C "$ROOT" rev-parse --short origin/main)). Push or pull first."; exit 1; }
    read -r -p "Deploy $(git -C "$ROOT" rev-parse --short HEAD) to PRODUCTION (lalabuba.com)? type 'deploy': " c
    [ "$c" = "deploy" ] || { echo "aborted"; exit 0; }
    $SSH "bash /opt/lalabuba/scripts/remote-deploy.sh prod"
    require_main "after"
    ;;
  secrets)
    env="${2:-}"
    { [ "$env" = "dev" ] || [ "$env" = "prod" ]; } || { echo "usage: deploy.sh secrets <dev|prod>"; exit 1; }
    [ -f "$ROOT/.secrets" ] || { echo "no .secrets at $ROOT/.secrets (see .secrets.example)"; exit 1; }
    suf="$([ "$env" = prod ] && echo PROD || echo DEV)"
    rdir="$([ "$env" = prod ] && echo /opt/lalabuba || echo /opt/lalabuba-dev)"
    if [ "$env" = prod ]; then
      read -r -p "Sync PROD secrets to lalabuba.com? type 'secrets': " c
      [ "$c" = "secrets" ] || { echo "aborted"; exit 0; }
    fi
    # Only sync app-config secrets (NAME_PROD / NAME_DEV); never the HETZNER_*/
    # GITHUB_* deploy creds. Value is piped to the server over stdin only.
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|\#*) continue ;; esac
      key="${line%%=*}"
      case "$key" in *_"$suf") : ;; *) continue ;; esac
      name="${key%_"$suf"}"
      val="${line#*=}"
      val="$(printf '%s' "$val" | sed -E "s/^[[:space:]]*//; s/[[:space:]]*$//; s/^[\"']//; s/[\"']$//")"
      [ -n "$val" ] || { echo "skip $name (empty)"; continue; }
      printf '%s' "$val" | $SSH "bash $rdir/scripts/remote-secret.sh $env $name"
    done < "$ROOT/.secrets"
    ;;
  rollback)
    env="${2:-prod}"
    $SSH "docker service rollback lalabuba-${env}_app"
    ;;
  logs)
    $SSH "docker service logs lalabuba-${2:-dev}_app --tail 60"
    ;;
  *)
    echo "usage: deploy.sh push [msg] | dev | prod | secrets <dev|prod> | rollback [dev|prod] | logs [dev|prod]"; exit 1
    ;;
esac
