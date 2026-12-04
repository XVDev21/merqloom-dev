# Run Merqloom locally

Use a checkout in a simple directory such as `~/merqloom-dev`. A path containing spaces and an apostrophe previously prevented Medusa's native migrations from running. The Compose workflow needs Docker Compose, Make and OpenSSL; its image pins Node 22.23.4 and pnpm 10.11.1.

## Full-stack Compose

For the first creation, from the physical checkout:

```bash
cd ~/merqloom-dev
make start
make status
make verify
```

`make start` creates ignored local secrets only when absent, builds the workspace image, starts PostgreSQL, Redis, Medusa/Admin and Next.js, and waits for their health checks. The equivalent commands are `./scripts/local-env.sh` and `docker compose up -d --build --wait --wait-timeout 360`. Database and Redis ports remain on `127.0.0.1:15432` and `127.0.0.1:16379`; the browser-facing backend and Admin are on `127.0.0.1:19000` and Studio and Store are on `127.0.0.1:18000`. The Admin development WebSocket also uses loopback port 19100. Containers use Compose DNS and internal ports. Stop any host app processes occupying those app ports before starting the containerized apps.

On the first local database, the backend runs the existing migrations and demo seed: a PHP region, manual payment and fulfillment settings, a publishable key, sample products and stock. Subsequent starts repeat the migration command without replacing existing records. The backend shares the scoped publishable key with the storefront through a Compose volume; PostgreSQL credentials are not passed to the storefront. Local HTTP cookie exceptions are enabled only in this development Compose configuration. Use fictional customer and address data.

After all four containers exist, Docker Desktop can stop and start the project. `docker compose stop` / `docker compose start` are the equivalent existing-container operations; app entrypoints wait for their dependencies again. Before the first `make start`, Desktop Start cannot create the missing app containers. `make stop` stops the four services without deleting their volumes. Never use `down --volumes` on data you intend to keep.

When upgrading an existing project to signed checkout, run `make start` once after acceptance. Local setup generates the ignored checkout signing secret if absent, and Compose updates both app environments while keeping the data volumes. Docker Desktop Start reuses existing environment settings. Later Desktop stop and start cycles use the updated containers.

Use `make status`, `make verify`, and `make logs` (or `docker compose logs -f backend storefront`) for service status, native Store/catalog readiness, and application output. If initialization fails, check that the selected project and its data services are healthy and that local configuration is present; the startup scripts emit fixed diagnostic codes without printing database credentials. `docker compose ps -a` and the bounded readiness checks help locate a failed service. Keep log captures free of credentials and customer data.

The development containers bind the app source and use the frameworks' development servers. Edits in `apps/storefront/src` and `apps/backend/src` reload without a rebuild; dependencies and generated output stay in the image/container. Run `make start` again after changing the lockfile, package manifests, or other image inputs. If a service cannot start after an image input change, inspect its status and logs before retrying.

Open Studio at http://127.0.0.1:18000, Store at http://127.0.0.1:18000/store, and native Admin at http://127.0.0.1:19000/app. For a new demo environment, issue an Admin invite inside the backend container and treat the printed invite as a secret:

```bash
docker compose exec backend pnpm --dir apps/backend exec medusa user --invite --email merchant@example.test
```

Open the [Desk Tray 3D study](http://localhost:18000/review/desk-tray-3d/index.html) on the storefront's existing port. Development Compose mounts the study read-only. If an existing storefront container predates that mount, apply the current Compose configuration with `docker compose -p merqloom-dev up -d --no-deps --no-build --wait storefront`.

## Optional host app workflow and backout

To keep the same database and Redis volumes while using host app processes, stop only the app containers first, then start the data services. Use Node 22.23.4 and pnpm 10.11.1 on the host. The optional tool installation below remains inside the ignored checkout directory.

```bash
cd ~/merqloom-dev
./scripts/local-env.sh
docker compose stop backend storefront
docker compose up -d --wait postgres redis
npm install --prefix .tools node@22.23.4 pnpm@10.11.1 --no-audit --no-fund
export PATH="$PWD/.tools/node_modules/.bin:$PATH"
export MEDUSA_DISABLE_TELEMETRY=true NEXT_TELEMETRY_DISABLED=1
pnpm install --frozen-lockfile
pnpm --dir apps/backend exec medusa db:migrate
./scripts/store-env.sh
pnpm build
```

Run `pnpm --dir apps/backend start` and `pnpm --dir apps/storefront start` in separate terminals. Development alternatives are `pnpm backend:dev` and `pnpm storefront:dev`. The store setup reads the active project's seeded key and carries the backend Redis URL and checkout signing secret into the ignored storefront environment. Confirm the selected project and database before using it. Stop the host app processes before returning to `make start` so they do not contend for ports 19000 and 18000.

## Portable production image contract

Build the independent images with `docker build --target backend-runtime -t merqloom-backend:local .` and `docker build --target storefront-runtime -t merqloom-storefront:local .`. These images have no source bind mounts, do not run the demo seed or migrations as their default command, and do not set the local HTTP exception. Run release migrations separately under the operator's control before starting a production backend. Use HTTPS for the Store's secure session cookies.

Provide backend `DATABASE_URL`, `REDIS_URL`, `STORE_CORS`, `ADMIN_CORS`, `AUTH_CORS`, `JWT_SECRET`, `COOKIE_SECRET`, and `AUTH_MFA_ENCRYPTION_KEY` at runtime. Provide storefront `MEDUSA_BACKEND_URL`, `MERQLOOM_REDIS_URL`, and `MEDUSA_PUBLISHABLE_KEY` at runtime. `PORT` selects the listener port in either image (defaults: backend 9000, storefront 8000). The runtime must supply reachable backing services and browser-facing allowed origins; it must keep secrets out of image layers and logs. Registry publication, deployment and cloud secret handling are separate work.

Set the same dedicated `MERQLOOM_CHECKOUT_SECRET` at runtime in both images. Generate 32 random bytes and encode them as 64 lowercase hex characters. Supply it through the runtime secret store and use HTTPS or a trusted internal connection for signed backend checkout. Coordinate release and rotation across both applications. A buyer can retry from the original browser after the services share a valid credential again. [Completion access and rollout](../verification/MQ-205-COMPLETION.md#configuration-and-rollout)

## Retained startup after an interruption

The development backend bind-mounts source from the shared checkout and runs `medusa db:migrate` at startup. Before starting the retained project, verify that the shared writer has a clean checkout of the accepted main revision. If a branch contains work in progress, coordinate the writer slot, preserve the branch and changes, and switch the shared checkout to accepted main before starting the existing containers. Start the existing `merqloom-dev` PostgreSQL and Redis containers first, then the existing backend and storefront. Verify all four health checks and `http://localhost:18000/store`. Keep proof migrations and fixtures in a verified disposable environment.

## Disposable integration verification

Use hosted Foundation and Compose for the fixed-loopback integration suite. The loopback setup below applies to a disposable runner. Local container-internal checks keep their test ports unpublished and use verified synthetic data.

`pnpm test` and checkout browser journeys create demo orders and reserve inventory. Run them only in an explicitly disposable checkout and Compose project with separate volumes, never against a demo database you want to keep. Select a distinct `COMPOSE_PROJECT_NAME` and any necessary `COMPOSE_FILE` overrides before starting it; choose free loopback ports. Configure that checkout's ignored backend `.env` with the selected PostgreSQL and Redis host ports, run `scripts/store-env.sh` against that same project, and ensure the app test endpoints on ports 19000 and 18000 are the disposable apps. Foundation uses a fresh disposable runner and retains `pnpm test` as its test entry point.

Before a suite, inspect `docker compose ls --all`, `docker compose ps`, and `ss -ltnp` (or the operating system's equivalent). Confirm all four services, their ports and backing volumes belong to the disposable project and no other project will be stopped or reset. `make test` requires `MERQLOOM_TEST_DISPOSABLE=yes`; its guard checks the selected project's service labels and published endpoints and compares the test checkout's configured database, Redis and publishable key to that project. It prints no credentials. The flag is an operator designation, not proof that data is disposable; do not set it until you have verified ownership.

Foundation configures the supplier HTTP test automatically. For an unpublished disposable reproduction, supply the matching `DATABASE_URL` and `MQ204_TEST_DATABASE_URL`, set `MQ204_TEST_DISPOSABLE=yes` and use that backend's loopback origin as `MQ204_TEST_ORIGIN`. Set `MQ204_TEST_BINDING_DIR` to a private test directory and configure the backend and test with its absent `mq204-owner.json` as `MERQLOOM_SUPPLIER_OWNER_FILE`. The confirmed disposable database needs the `merqloom.mq204_import_test` database setting set to `enabled` before the test can write. [Hosted setup](../../.github/workflows/foundation.yml) · [Supplier verification](../verification/MQ-204.md)

```bash
./scripts/store-env.sh
MERQLOOM_TEST_DISPOSABLE=yes make test
MERQLOOM_TEST_DISPOSABLE=yes node scripts/mq106-compose-smoke.mjs
```

The first command above writes only an ignored file. The smoke has its own project and endpoint guard. Run browser checks against the same disposable stack. For a clean replay, create another disposable project and volumes; removing a project's volumes permanently deletes its orders, products and accounts, so verify ownership before any removal.

## Optional UX-003 workspace fixtures

After Sol accepts the UX-003 change and authorizes the retained-demo rollout, an operator may add the four workspace products incrementally. They are never created by startup or migrations. First inspect the Compose project, database/Redis volumes and app endpoints as above, and identify the native Store ID of the intended **demo** database. For the standard local project, this read-only query lists the seeded Store:

```bash
docker compose -p merqloom-dev exec -T postgres psql -U merqloom -d merqloom -c "select id, name from store where deleted_at is null;"
```

Confirm that ID belongs to the intended synthetic demo, then supply it explicitly; replace the placeholder rather than copying it literally:

```bash
ux003_target_store=store_REPLACE_WITH_VERIFIED_DEMO_STORE_ID
docker compose -p merqloom-dev exec -e UX003_DEMO_STORE_ID="$ux003_target_store" -e UX003_CONFIRM=workspace-essentials backend pnpm --dir apps/backend exec medusa exec ./src/scripts/ux003-demo-catalog.ts
```

The command checks the declared Store against the accepted synthetic tray and pouch, Philippine PHP region, linked channel, Demo warehouse and tray shipping profile. It preflights collection handles, product handles, variant SKUs and inventory ownership before writes and rejects collisions. An advisory lock prevents overlapping runs of this command. A completed replay leaves existing products, prices and stock untouched. If interrupted, rerun **only this command** against the same verified target: owned products with an unfinished stock marker are completed only when no current or deleted inventory level exists. Deleted levels and completed stock are never replenished automatically. Conflicting, deleted, renamed or unowned fixture records require operator review; do not overwrite them or rerun the initial seed. The confirmation and Store ID are operator checks, not authorization to use production data.
