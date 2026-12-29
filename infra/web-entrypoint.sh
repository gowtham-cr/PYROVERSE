#!/bin/sh
# Hashes the site password at start, so only the host's secret store holds it, and refuses to start open.
set -eu
: "${SITE_PASSWORD:?SITE_PASSWORD is not set: refusing to serve the site without a password}"
API_UPSTREAM="${API_UPSTREAM:-${API_HOST:?API_UPSTREAM (host:port) or API_HOST is not set}:8000}"
if [ "${#SITE_PASSWORD}" -lt 12 ]; then
  echo "SITE_PASSWORD must have at least 12 characters" >&2
  exit 1
fi
SITE_USER="${SITE_USER:-pyroverse}"
SITE_ADDRESS="${SITE_ADDRESS:-:${PORT:-10000}}"
SITE_PASSWORD_HASH="$(printf '%s' "$SITE_PASSWORD" | caddy hash-password --bcrypt-cost 12)"
unset SITE_PASSWORD
export API_UPSTREAM SITE_USER SITE_ADDRESS SITE_PASSWORD_HASH
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
