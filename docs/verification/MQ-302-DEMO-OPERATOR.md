# Merqloom demo operator walkthrough

Use this walkthrough to show a shopper's purchase and the merchant's fulfillment view on a disposable fixture. The first path uses direct warehouse stock and a guest shopper. The second uses one configured synthetic merchant, imported supplier stock, a signed-in shopper and a mock supplier. Orders are simulated and generate no real charges or deliveries.

## Before the walkthrough

Use the single shared checkout at the accepted demo revision and the existing Docker Desktop engine. This recipe uses its `merqloom-dev-workspace:local` image from the supported [local workflow](../architecture/LOCAL_ENVIRONMENT.md), PostgreSQL 16, Redis 7, Node 22 and the installed Playwright CLI. The private app container builds the current source and installs Chromium. The retained project continues serving `localhost:18000`. These verification endpoints use the same Store port inside the disposable app container and publish zero host ports.

The disposable names used below are `mq302-app`, `mq302-postgres`, `mq302-redis` and `mq302-demo`. Run from the repository root. If any of these container or network names already belong to a prior setup, inspect its labels and volumes first and use the reset procedure. Keep the scratch directory outside Git.

```bash
set -euo pipefail
umask 077
mkdir -p .cache
state=$(mktemp -d "$PWD/.cache/mq302.XXXXXX")
test -z "$(docker ps -a --filter name=^/mq302-app$ --format '{{.Names}}')"
test -z "$(docker ps -a --filter name=^/mq302-postgres$ --format '{{.Names}}')"
test -z "$(docker ps -a --filter name=^/mq302-redis$ --format '{{.Names}}')"
docker image inspect merqloom-dev-workspace:local >/dev/null
docker network create --label merqloom.test=mq302 mq302-demo

node --input-type=module - "$state" <<'JS'
import { writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const dir = process.argv[2]
const secret = () => randomBytes(32).toString('hex')
const password = secret()
const url = `postgresql://merqloom:${password}@postgres:5432/mq203a_proof?sslmode=disable`
const store = 'http://127.0.0.1:18000'
const admin = 'http://127.0.0.1:19001'
const writeEnv = (name, env) => writeFileSync(`${dir}/${name}.env`,
  Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode: 0o600 })
writeEnv('postgres', { POSTGRES_USER: 'merqloom', POSTGRES_PASSWORD: password, POSTGRES_DB: 'mq203a_proof' })
writeEnv('proof', {
  DATABASE_URL: url, MQ203A_PROOF_DATABASE_URL: url, REDIS_URL: 'redis://redis:6379',
  JWT_SECRET: secret(), COOKIE_SECRET: secret(), AUTH_MFA_ENCRYPTION_KEY: secret(),
  MERQLOOM_CHECKOUT_SECRET: secret(), MERQLOOM_LOOPBACK_HTTP: 'true', MERQLOOM_CHECKOUT_MODE: 'simulation',
  MEDUSA_DISABLE_TELEMETRY: 'true', MEDUSA_WORKER_MODE: 'server',
  STORE_CORS: store, ADMIN_CORS: admin, AUTH_CORS: `${store},${admin}`,
  MERQLOOM_MQ203A_DISPOSABLE: 'yes', MQ203A_PROOF_ORIGIN: admin,
  MERQLOOM_SUPPLIER_ROUTING_PROOF: 'true', MERQLOOM_SUPPLIER_DISPATCH_PROOF: 'true',
  MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF: 'true', MERQLOOM_SUPPLIER_OWNER_FILE: '/run/mq302/owner.json',
})
writeFileSync(`${dir}/playwright.json`, JSON.stringify({ browser: { browserName: 'chromium',
  launchOptions: { executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] } } }), { mode: 0o600 })
JS

start_data() {
  volume=$1
  test -z "$(docker volume ls --filter "name=^${volume}$" --format '{{.Name}}')"
  docker volume create --label merqloom.test=mq302 "$volume"
  docker run -d --name mq302-postgres --label merqloom.test=mq302 --network mq302-demo \
    --network-alias postgres --env-file "$state/postgres.env" --memory 900m \
    -v "$volume:/var/lib/postgresql/data" postgres:16-alpine
  docker run -d --rm --name mq302-redis --label merqloom.test=mq302 --network mq302-demo \
    --network-alias redis redis:7-alpine redis-server --save "" --appendonly no
  for attempt in $(seq 1 20); do
    if docker exec mq302-postgres pg_isready -h 127.0.0.1 -U merqloom -d mq203a_proof; then return; fi
    sleep 1
  done
  return 1
}

start_data mq302-demo-pg-first
docker run -d --rm --name mq302-app --label merqloom.test=mq302 --network mq302-demo \
  --memory 2800m --cpus 3 --shm-size 128m --env-file "$state/proof.env" \
  -e NEXT_TELEMETRY_DISABLED=1 -e NODE_OPTIONS=--max-old-space-size=1350 \
  -v "$state:/run/mq302" -v "$PWD/scripts:/workspace/scripts:ro" \
  -v "$PWD/apps/backend/medusa-config.ts:/workspace/apps/backend/medusa-config.ts:ro" \
  -v "$PWD/apps/backend/src:/workspace/apps/backend/src:ro" \
  -v "$PWD/apps/storefront/src:/workspace/apps/storefront/src:ro" \
  -v "$PWD/apps/storefront/public:/workspace/apps/storefront/public:ro" \
  -v "$PWD/apps/storefront/next.config.mjs:/workspace/apps/storefront/next.config.mjs:ro" \
  merqloom-dev-workspace:local sleep infinity
docker exec mq302-app sh -c 'apt-get update -qq && apt-get install -y --no-install-recommends chromium' > "$state/chromium.log" 2>&1
docker cp "${MQ302_PLAYWRIGHT_CLI_DIR:-$HOME/.local/lib/node_modules/@playwright/cli}" mq302-app:/opt/mq302-playwright
```

Confirm that the three containers carry `merqloom.test=mq302`, have zero published bindings and are on `mq302-demo`. Read the PostgreSQL mount and verify the volume has the same test label. The database has the explicit name `mq203a_proof` and the generated paired secret is private to the scratch folder.

```bash
docker inspect mq302-app mq302-postgres mq302-redis \
  --format '{{.Name}} {{index .Config.Labels "merqloom.test"}} {{len .HostConfig.PortBindings}}'
docker inspect mq302-postgres --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}'
docker volume inspect "$volume" --format '{{.Name}} {{index .Labels "merqloom.test"}}'

migrate() {
  docker exec --env-file "$state/proof.env" -e MERQLOOM_SUPPLIER_ROUTING_PROOF=false \
    -e MERQLOOM_SUPPLIER_DISPATCH_PROOF=false -e MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF=false \
    mq302-app pnpm --dir apps/backend exec medusa db:migrate > "$state/migrated.log" 2>&1
}

start_backend() {
  docker exec --env-file "$state/proof.env" mq302-app sh -c '
    cd apps/backend
    MQ203A_FIXTURE_ACTION=init-operation pnpm exec medusa exec ./src/scripts/mq203a-routing-fixture.ts &&
    MQ203A_FIXTURE_ACTION=link pnpm exec medusa exec ./src/scripts/mq203a-routing-fixture.ts
  ' > "$state/proof-setup.log" 2>&1
  docker exec -d --env-file "$state/proof.env" mq302-app sh -c '
    cd apps/backend/.medusa/server
    NODE_ENV=production exec node ../../node_modules/@medusajs/cli/cli.js start \
      --host 127.0.0.1 --port 19001 >/run/mq302/backend.log 2>&1
  '
  for attempt in $(seq 1 20); do
    if docker exec mq302-app node -e 'fetch("http://127.0.0.1:19001/health").then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>process.exitCode=1)'; then return; fi
    sleep 1
  done
  return 1
}

migrate
docker exec mq302-app pnpm --workspace-concurrency=1 -r build > "$state/build.log" 2>&1
start_backend
bash scripts/mq302-demo-run.sh "$state" | tee "$state/summary.jsonl"
```

Run one migrator at a time and wait for PostgreSQL readiness on TCP. The migrations run with proof flags disabled. Only then initialize proof tables, link topology and start the proof runtime. Start Admin and Store inside the same unpublished app namespace. The runner verifies labeled containers, the private scratch mount and the fresh fixture before browser actions. The two dispatch scans use the existing guarded Medusa command.

## Present the two journeys

1. **Direct guest checkout.** Open the Desk tray, keep the Natural finish and add one. Enter synthetic contact and delivery details. At review, show PHP 450 for the item, PHP 10 simulated shipping and PHP 0 tax. Place the test order and show the PHP 460 receipt. The runner uses JavaScript disabled and verifies that the same-cart retry returns the same receipt.
2. **Merchant stock import.** From authenticated Suppliers in native Admin, import the synthetic `POUCH-NATURAL` row mapped to `MQ-SUPPLIER-POUCH`. The current timestamp and quantity two are generated when the browser runs. Point to one applied row and current stock. The operator and buyer accounts are provisioned inside the verified fixture. Any manual login uses the private actor file in that environment.
3. **Supplier purchase.** Open the Organizer pouch from the catalog, choose Natural and sign in. The selected finish stays active. Review PHP 320 for one pouch, PHP 10 simulated shipping and PHP 0 tax. Place a test order for PHP 330. Follow the receipt link to **Order received**. A retry returns this same supplier order. The direct order has its own distinct cart link.
4. **Same order, two views.** The worker reconciles the order and the merchant opens the accepted mock request. Show that **Open order** points to the same native order the buyer sees. The buyer reads **Preparing your order** at this point. A second scan should still leave one request attempt and one fulfillment with no shipment or labels.
5. **Separate shipment.** The operator records a simulated native shipment. The buyer sees **Order shipped** only after that separate step. This API-assisted stage demonstrates the shipment state. The runner uses the native shipment endpoint with notifications disabled.

The command leaves sanitized JSON summaries and redacted captures in the scratch folder. Generated browser code and raw Playwright logs can contain synthetic credentials, contact fields, order references and local paths. Keep those files private. Use only reviewed captures and aggregate checks when sharing.

## Reset for a clean replay

1. Record the reviewed images and JSON summary. Verify the `mq302` labels, unpublished bindings and exact PostgreSQL volume attachment with the preceding inspection commands. Keep the previous volume until the replay proves isolation.
2. Stop the disposable Store and backend processes inside `mq302-app` and close its browser session if it is still open. Move the generated `owner.json`, `actors.json`, `order.json`, `storefront.env`, `stage-*.js`, logs and images into a private subdirectory. Keep `proof.env`, `postgres.env` and `playwright.json` in the scratch root. This keeps credentials, screenshots and summaries from different runs separate.
3. Stop only `mq302-postgres` and `mq302-redis`, then remove the stopped `mq302-postgres` container. Start a new volume with `start_data mq302-demo-pg-second`. This starts a new empty Redis. The prior labeled volume remains separate.
4. Run `migrate`, `start_backend` and the runner again. Reuse the production builds and browser installation while the source revision is unchanged. Expect initial zero for orders, imports and dispatch requests. Expect two different native cart links within each run, with replays preserving the original order in that run.

After verification, stop the three labeled disposable containers, remove the stopped disposable PostgreSQL container, and remove the labeled network once no containers are attached. Dispose of old test volumes only after rechecking their exact names and labels. Retained `merqloom-dev` volumes and services stay available for the user's normal workflow.

The [portfolio record](MQ-302.md) contains the redacted evidence, actual rehearsal results and release limits.
