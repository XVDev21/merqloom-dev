# MQ-401-0 · Runner evidence (W2–W5)

Lane MQ-401-T. Contract: [MQ-401-0-PRESTAGING.md](../handoffs/MQ-401-0-PRESTAGING.md). Base `959b072`. Disposable synthetic data only. Nothing here closes MQ-401; that is decided at C7 on the staged image.

## How to run

```
node scripts/mq401-runner.mjs                 # every group and the leak check: the acceptance run
node scripts/mq401-runner.mjs --group NAME    # limits | headers | restore | perf; iteration only
node scripts/mq401-runner.mjs --red           # limits and headers must fail with the recorded gaps ignored
```

It needs a clean tree (it archives `HEAD`), runs on an internal Docker network with no published ports, takes the `c5-heavy` lock and removes only what it created.

## Result

The full run passed at `a38de3d`: every group, the leak check (32 markers, none in any log or result) and verified cleanup. The red control at the same head failed limits and headers with the recorded gaps ignored. Commits after `a38de3d` add only this note and the raw figures.

Raw figures: [MQ-401-0-baselines.json](MQ-401-0-baselines.json).

| # | Label | Evidence |
| --- | --- | --- |
| W2 | Evidenced now (413 or recorded gap); Proposed (rate, timeout); Waits for staging (429 at the ingress) | `mq401-limits.test.mjs` |
| W3 | Evidenced now | `mq401-headers.test.mjs` |
| W4 | Evidenced now (lab); Proposed (budgets); Waits for staging (field, k6) | `mq401-perf.mjs`, `mq401-lab.js`, unchanged `mq301-checkout-baseline.mjs` |
| W5 | Evidenced now (local); Waits for staging (staged backup, RPO) | `mq401-restore.mjs` |

## W2: body limits and request rate

| Class | Measured |
| --- | --- |
| Declared limit, exercised: activation, supplier imports, supplier retry | 413 just over the limit and at 1.5 MB |
| Declared limit, internal buyer session and transfer | Answer 404 whatever the size: `middlewares.ts:261-272` rewrites every client error, 413 included |
| Declared limit, presentation, publication, quote request and supplier mappings | Not exercised: their profile is off, so 404 whatever the size |
| Framework default: webhook, `/auth/*`, native Store and Admin | 50 KB accepted by the parser, 150 KB and 1.5 MB refused with 413 |
| Framework default: applicant preview, order transfer routes | 404 at every size in this profile; no limit observed |
| Merchant server action | 50 KB and 150 KB answer 200; 1.5 MB answers 500 (G-W2-2) |
| No limit: cart, checkout and buyer sign-in handlers | 6 MB accepted, 303 (G-W2-1) |
| Admin file upload | Listed only, not sent |

**The internal 1 KB limit.** On a C1 buyer binding profile with a signing secret generated inside the run, a valid signed request padded to 500 bytes answers 200 with the customer, and padded to 2 KB answers 404. So the limit on `/internal/buyer/session` is applied. `/internal/buyer/transfer` has the same declaration and is **not independently observed**.

**A method that failed.** A request that declared a `Content-Length` and sent no body was meant to show an applied limit by an immediate answer. Its control failed: routes that provably answer 413 also waited past 3 seconds. It was dropped and decides nothing.

**Side effects.** Row counts of all tables before and after are equal except one `payment_proof_refusal`, which the unsigned webhook records by design (C4-0: a code and a time).

**Rate.** 100 `GET /store/regions` and 30 failed password sign-ins, all started at once with one synthetic unknown account, got no 429. No request-rate limit is applied by the application (G-W2-3, waits for the ingress).

### Proposed budgets (for Xyrel and staging; nothing is enforced)

Based on behaviour and code, not on load measurements.

| Route class | Per client rate | Upstream timeout |
| --- | --- | --- |
| Sign-in, registration and `/auth/*` | 10 per minute | 10 s (the storefront already uses 10 s) |
| Cart and checkout posts | 60 per minute | 20 s (as `cart-native.ts`) |
| Public catalog and pages | 300 per minute | 5 s (as `catalog.ts`) |
| Payment webhook | 120 per minute per provider | 10 s |
| Admin and merchant | 120 per minute | 30 s |
| Request body at the ingress | 1 MB except Admin upload | — |

## W3: cache and robots headers

The table has one row per ID of the audit's W3 table. Recorded gaps:

| Gap | Rows | Observed |
| --- | --- | --- |
| G-W3-1 | A10–A14 | no `noindex` |
| G-W3-2 | A17 merchant sign-in | no `noindex` |
| G-W3-3 | B1–B3 storefront posts | no `Cache-Control` |
| G-W3-4 | C2, C3 applicant, anonymous | 401 without `Cache-Control` |
| G-W3-5 | C17, C18, C20 me and orders | native auth, cart, customer, payment collection and Admin answers without `Cache-Control` |

- No secret, session or identity value appeared in a public response, anonymously or as a signed-in synthetic buyer (email, customer ID, both tokens, storefront cookies). The anonymous pass also found no `MERQLOOM_`, `error_code` or stack frame.
- A1–A3 and A6 are public pages but are sent `private, no-store` (Next dynamic default). A5 and A8 are sent `s-maxage=31536000`.
- **Not exercised:** A18 (applicant pages inside their profile). The rows measured here are labelled A19, the closed-profile answers. The Auth0 redirect behind A15 (503 here: buyer sign-in is not configured). Gated routes are exercised only as their 404. B4 is recorded, not judged.

## W4: representative performance

**Conditions.** 12-thread laptop with 15 GiB, other projects' containers running. Lab: 390×844, 4× CPU, 150 ms latency, 200 kB/s down, 93.75 kB/s up, cache off, medians of three, on loopback. These numbers are only for relative budgets.

| Route | Catalog | LCP ms (range) | CLS | Bytes |
| --- | --- | --- | --- | --- |
| /store | 6 | 604 (596–604) | 0.0294 | 257446 |
| /store/desk-tray | 6 | 488 (484–492) | 0.0125 | 206562 |
| /store/cart | 6 | 488 (488–492) | 0.0016 | 206345 |
| /store/support | 6 | 460 (460–480) | 0.0027 | 197533 |
| /store | 500 | 604 (600–616) | 0.0294 | 250229 |
| /store/desk-tray | 500 | 504 (496–504) | 0.0125 | 206562 |
| /store/cart | 500 | 484 (480–492) | 0.0016 | 206347 |
| /store/support | 500 | 456 (452–464) | 0.0027 | 197532 |
| order status | fixture | 452 (452–472) | 0.0024 | 196678 |

Work counts from the unchanged MQ-301 script (one flow, not latency):

| Stage | Lines | API calls (6 / 500) | SQL (6 / 500) |
| --- | --- | --- | --- |
| Platform | 0 | 0 / 0 | 0 / 0 |
| catalog | 0 | 3 / 3 | 24 / 24 |
| PDP | 0 | 3 / 3 | 31 / 31 |
| checkout details | 1 | 1 / 1 | 15 / 15 |
| prepare | 1 | 9 / 9 | 436 / 436 |
| review | 1 | 1 / 1 | 21 / 21 |
| place order | 1 | 4 / 4 | 142 / 142 |
| confirmation | 1 | 0 / 0 | 0 / 0 |
| checkout details | 3 | 1 / 1 | 15 / 15 |
| prepare | 3 | 13 / 13 | 485 / 485 |
| review | 3 | 1 / 1 | 21 / 21 |
| place order | 3 | 8 / 8 | 192 / 192 |
| confirmation | 3 | 0 / 0 | 0 / 0 |

The script prints `skuCount: 6` from a constant; the large run has 500 published products (6 seeded, 494 generated through the Admin API).

**Proposed route budgets (lab, same conditions).** LCP ≤ 1.0 s, CLS ≤ 0.1, transferred bytes ≤ 300 kB on store, product, cart, order status and support. At checkout: review ≤ 25 statements, place order ≤ 250, prepare ≤ 550. No caching decision is made.

## W5: backup and restore

Source: database `mq_c5b` after the C6 journeys, with its three `merqloom.*` markers. Restored with `pg_restore --create` into a fresh Postgres before any backend started: all 165 tables (1171 rows, counts and checksums), 8 sequences, the database settings and the order state of all 12 orders are equal (refunded 2, awaiting_payment 3, preparing 1, shipped 1, delivered 1, paid_sending 1, partly_refunded 1, cancelled 1, payment_failed 1). Restore took 627 ms, the dump was 567914 bytes, and the backup was 2230 ms old at restore.

- The control restore without `--create` returned the same rows and **no** `merqloom.*` settings.
- Redis (sessions, workflow and event state) is outside the dump.
- The order states were read with `medusa exec`, with no job or subscriber; the dispatch tables' checksums were unchanged. The read clock (`now`) is left out of the comparison.
- The restore time and backup age are local observations, not an RTO or RPO.

## Review points (Sonnet, `02a4659`)

Taken: A19 labels (1), A15 comment (2), `noindex:false` on public rows (3), signed-in leak pass and patterns (4), a separate cart for the C18 rows (5), B4 cache header recorded (6), the line-item and payment-collection rows (7), `at1536kb` asserted (8). Left: follow-ups for G-W2-1 to G-W2-3 (9) are in the gap register.

## Limitations and gaps

- MQ-302 demo (`mq302-demo-browser.js`) was not re-run: it needs its own `mq302-*` containers and fixture flow and does not fit this runner.
- The order states present in one run vary with timing; the comparison is between the source and its own restore.

## Rollback

Documents and scripts only. Revert the PR.
