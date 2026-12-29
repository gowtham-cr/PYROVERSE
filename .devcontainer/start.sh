#!/usr/bin/env bash
# Start the full stack in a codespace. Safe to run again: running services are kept.
set -euo pipefail
cd "$(dirname "$0")/.."

wait_for() { # name, seconds, command...
  local name=$1 limit=$2 i
  shift 2
  for ((i = 0; i < limit; i++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "$name did not become ready within ${limit}s" >&2
  return 1
}

wait_for "Docker" 60 docker info
GIT_SHA=$(git describe --always --dirty --abbrev=7 2>/dev/null || echo unknown)
export GIT_SHA
docker compose up -d --build
wait_for "API" 120 curl -fsS http://localhost:8000/api/v1/health

if ! curl -fsS http://localhost:5173 >/dev/null 2>&1; then
  # Vite rejects unknown Host headers; allow the Codespaces forwarding domain.
  __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=.app.github.dev \
    setsid nohup npm --prefix frontend run dev -- --host 0.0.0.0 --strictPort \
    >/tmp/pyroverse-frontend.log 2>&1 </dev/null &
fi
wait_for "Frontend (see /tmp/pyroverse-frontend.log)" 60 curl -fsS http://localhost:5173

docker compose ps
if [ -n "${CODESPACE_NAME:-}" ]; then
  domain=${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}
  echo "Frontend:   https://${CODESPACE_NAME}-5173.${domain}"
  echo "API health: https://${CODESPACE_NAME}-8000.${domain}/api/v1/health"
fi
