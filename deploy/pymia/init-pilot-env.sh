#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
if [[ -e .env.pilot ]]; then
  echo "STOP: .env.pilot already exists; refusing to rotate secrets." >&2
  exit 1
fi
# Sandbox-only keys. Do not reuse for production or print their values.
# All DB passwords are hex, safe to embed in PostgreSQL connection URLs.
(
  set -o noclobber
  {
    printf 'APP_BASE_URL=http://localhost:3000\n'
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'META_WEBHOOK_VERIFY_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'META_APP_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'BOT_API_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'ALLOWED_WA_IDS=100000000000\n'
  } > .env.pilot
)
echo "Sandbox environment created locally; no live Meta or LLM credentials configured."
