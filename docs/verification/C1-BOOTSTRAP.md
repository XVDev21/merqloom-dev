# C1-S1a · Isolated Philippine USD bootstrap

Base `123625ea8f18d36d77e20e9b8143848eedcaee68`. Scope follows the [entry contract](../handoffs/C1-ENTRY.md#c1-s1a--clean-bootstrap). Run a single migrator. The supported development startup is `sh scripts/container/backend-dev.sh` inside the workspace image. Set `MERQLOOM_BOOTSTRAP_PROFILE=commercial` only on the verified isolated backend. Leave the variable unset for the accepted PHP demo. Use a private database, Redis and network with no published ports. Container DNS PostgreSQL connections use the local `sslmode=disable` setting already used by Compose.

The script checks the database before migration, then checks the resulting topology before publishing a key and serving. A pinned region name and currency identify the profile. Preserve that identity and the commercial channel, country and default links. An unrecognized or ambiguous topology requires operator inspection. Bare `medusa db:migrate` can skip previously recorded scripts and bypasses the startup guard. Use the guarded startup for actual profile verification. Do not run two migrators against one database. Reverting source does not convert commercial data back into demo data.

## Disposable verification

Use a fresh tagged PostgreSQL/Redis pair on an unpublished Docker network. Verify the exact database and runner networking first. For the test entry only, set `MERQLOOM_C1_DISPOSABLE=yes` and the database-local `merqloom.c1_disposable` setting to `enabled` on the disposable databases below. Synthetic settings and temporary logs stay outside Git. The test entry rejects other database names and an absent database setting.

| Check | Observed result |
| --- | --- |
| Accepted-base red run with the commercial variable | Migrate succeeded but produced one PHP region, two demo products and one fictional supplier. |
| Clean commercial migration and topology check | One PH USD region, USD as the only default store currency, one linked sales channel and one scoped key. Zero products, suppliers, orders, customers, users and shipping options before test fixtures. |
| Restart and profile mismatch | Ran migration with `--skip-scripts`, verified unchanged topology, then started through the normal container entry. Demo-to-commercial, commercial-to-unset and unknown-profile attempts exited before migration. |
| Independent provisioning twice | `pnpm --dir apps/backend exec medusa exec ./src/scripts/c1-bootstrap-test.ts prices` on `mq_c1_s1a_green` checked clean counts, ran the provisioner twice and verified stable store, region, channel and key identities. It then created two synthetic variants. |
| Interrupted-state recovery | On a separate clean commercial `mq_c1_s1a_retry` database, simulated an interruption after key creation by removing its single synthetic key/channel link before serving. The `partial` test entry restored the exact link via the native workflow and repeated provisioning with stable IDs. Postflight passed. This exercised the persisted boundary state. |
| Native pricing | Inside the disposable backend, `MERQLOOM_C1_ORIGIN=http://127.0.0.1:9000 node --test scripts/c1-bootstrap.test.mjs` passed. USD 12.34 × 2 produced a USD 24.68 native subtotal. A PHP-only variant had no USD calculated price and cart creation rejected it. |
| PHP demo upgrade/restart | Created a synthetic PHP 460 native order through the demo Store API. Re-ran migration with the demo profile and checked that order currency, cart/order link, variant prices and stock/reservation quantities matched the prior snapshot. |

The first two baseline attempts timed out because the disposable PostgreSQL URL lacked the existing Compose TLS setting. Adding `sslmode=disable` to that disposable URL allowed the red run. A schema-only Medusa exec populated default Store, channel and key records before the fixture could model a blank database. The focused recovery test uses the known commercial key-link boundary instead.

This proof creates no commercial delivery options or payments. USD receipt and simulated checkout replay belong to S1b. Buyer identity belongs to S2. Use CI and the focused disposable fixture for confirmation after code changes.
