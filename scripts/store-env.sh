#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
umask 077
key=$(docker compose exec -T postgres psql -U merqloom -d merqloom -Atc "select token from api_key where title='Default Publishable API Key' and type='publishable' and revoked_at is null and deleted_at is null")
[[ "$key" =~ ^pk_[[:alnum:]]+$ ]] || { echo 'Expected one active seed publishable key.' >&2; exit 1; }
redis_url=$(sed -n 's/^REDIS_URL=//p' apps/backend/.env)
[[ "$redis_url" == redis://* || "$redis_url" == rediss://* ]] || { echo 'Expected the backend Redis URL.' >&2; exit 1; }
checkout_secret=$(sed -n 's/^MERQLOOM_CHECKOUT_SECRET=//p' apps/backend/.env)
[[ "$checkout_secret" =~ ^[a-f0-9]{64}$ ]] || { echo 'Run the local setup script to provision checkout signing.' >&2; exit 1; }
printf 'MEDUSA_PUBLISHABLE_KEY=%s\nMEDUSA_BACKEND_URL=http://127.0.0.1:19000\nMERQLOOM_REDIS_URL=%s\nMERQLOOM_CHECKOUT_SECRET=%s\n' "$key" "$redis_url" "$checkout_secret" > apps/storefront/.env.local
