#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
umask 077
if [[ ! -e .env ]]; then
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" > .env
fi
# Only read the generated hex value. Never execute an environment file.
password=$(sed -n 's/^POSTGRES_PASSWORD=\([a-f0-9]\{64\}\)$/\1/p' .env)
[[ -n "$password" ]] || { echo 'Expected a generated local database password in .env' >&2; exit 1; }
if ! grep -q '^MERQLOOM_CHECKOUT_SECRET=' .env; then
  printf '\nMERQLOOM_CHECKOUT_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
fi
checkout_secret=$(sed -n 's/^MERQLOOM_CHECKOUT_SECRET=//p' .env)
[[ "$checkout_secret" =~ ^[a-f0-9]{64}$ ]] || { echo 'Expected a generated checkout signing secret in .env' >&2; exit 1; }
# Merchant Google: separate generated merchant SDK and assertion secrets. Never copies or reuses buyer values.
for name in MERQLOOM_MERCHANT_AUTH0_SECRET MERQLOOM_MERCHANT_ASSERTION_SECRET; do
  if ! grep -q "^$name=" .env; then
    printf '%s=%s\n' "$name" "$(openssl rand -hex 32)" >> .env
  fi
  [[ "$(sed -n "s/^$name=//p" .env)" =~ ^[a-f0-9]{64}$ ]] || { echo "Expected a generated $name in .env" >&2; exit 1; }
done
if [[ "$(sed -n 's/^MERQLOOM_MERCHANT_AUTH0_SECRET=//p' .env)" == "$(sed -n 's/^MERQLOOM_MERCHANT_ASSERTION_SECRET=//p' .env)" ||
      "$(sed -n 's/^MERQLOOM_MERCHANT_AUTH0_SECRET=//p' .env)" == "$(sed -n 's/^AUTH0_SECRET=//p' .env)" ]]; then
  echo 'The merchant SDK secret must differ from the assertion secret and the buyer session secret.' >&2
  exit 1
fi
if [[ ! -e apps/backend/.env ]]; then
  cat > apps/backend/.env <<ENV
DATABASE_URL=postgres://merqloom:$password@127.0.0.1:15432/merqloom
REDIS_URL=redis://127.0.0.1:16379
AUTH_MFA_ENCRYPTION_KEY=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
COOKIE_SECRET=$(openssl rand -hex 32)
MERQLOOM_CHECKOUT_SECRET=$checkout_secret
STORE_CORS=http://127.0.0.1:18000
ADMIN_CORS=http://127.0.0.1:19000
AUTH_CORS=http://127.0.0.1:18000,http://127.0.0.1:19000
ENV
elif ! grep -q '^MERQLOOM_CHECKOUT_SECRET=' apps/backend/.env; then
  printf '\nMERQLOOM_CHECKOUT_SECRET=%s\n' "$checkout_secret" >> apps/backend/.env
elif [[ "$(sed -n 's/^MERQLOOM_CHECKOUT_SECRET=//p' apps/backend/.env)" != "$checkout_secret" ]]; then
  echo 'The local Compose and host backend checkout signing secrets must match.' >&2
  exit 1
fi
