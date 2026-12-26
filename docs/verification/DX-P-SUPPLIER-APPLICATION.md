# DX-P · supplier applications (proof setups only)

**This is not a production feature.** On any install without the flag and the marked disposable database there is no form, no Apply button, no submit route and no table. Collecting real applicants' details needs Xyrel's approval of privacy and retention terms first (Xyrel chose proof-only, 26 December 2026).

Contract: `docs/handoffs/DX-0-DESIGN-AND-ACCOUNTS.md`, lane DX-P. Base: main `180a934`.

## The gate

| Part | On only when |
|---|---|
| Backend module and migration | `MERQLOOM_SUPPLIER_APPLICATION_PROOF=yes` and the database is named `mq_dxp`. The flag with any other database name refuses to start. |
| Migration `Migration20261226000100` | the connected database is `mq_dxp` and carries the database-level marker `merqloom.dxp_supplier=enabled` |
| `POST /store/supplier-application` | flag, database name and marker; otherwise an empty private 404 |
| Form, handler and Apply button (storefront) | `MERQLOOM_SUPPLIER_APPLICATION_PROOF=yes`; otherwise 404 and no link |
| Operator command | as the submit route; otherwise it refuses |

**What the flag shows and what the database protects.** The storefront cannot see the database, so it shows the form, the handler and the Apply button on the flag alone: that is presentation only. Every write needs the backend gate as well: the flag, the database named `mq_dxp` and its marker. A storefront flag without the backend gate shows a form whose every send answers "can't confirm" (the backend's empty 404 is a refusal) and stores nothing.

## What it does

- `/start/supplier/apply` posts natively (no script needed) to a same-origin handler with the shared 16 KB form cap, which calls the backend route (16 KB body limit).
- Stored: business name, contact name, contact email, country, product categories, fulfilment and message, plus id, status, revision, the request key, a digest of the fields and timestamps. The consent box is required and not stored. No IP address is stored.
- Sending one loaded form more than once returns its first result. The same key with changed fields is refused.
- The same fields sent again within 24 hours under another key (Back, then send) get the normal confirmation and store nothing. The answer is the one any new application gets: once the day is full, a copy is refused like the rest, so it never shows that those details were already sent.
- **Interim abuse bound:** at most 50 new applications in any rolling 24 hours for the whole installation, until G-W2-3 gets a request rate limit. There is no per-address rule, so a flood can use up a day's 50.
- The confirmation says only that the application was received and that an operator will review it. No email is sent, and no account or supplier is created.
- **Receipt (DX-P-R1).** The page confirms only for a verified receipt, never for `?sent=1` alone. The handler believes a send only when the backend answers a 2xx with exactly `{"status":"received"}`. It then stores a random 64-hex token in the storefront Redis (`merqloom:supplier:receipt:<token>`, 10 minutes) and sets cookie `merqloom_supplier_receipt` (HttpOnly, SameSite=Strict, Path `/start/supplier/apply`, Max-Age 600, Secure except on loopback HTTP). `confirmReceipt()` takes the token once (GETDEL): missing, forged, malformed, expired, used or unreadable is no confirmation. The token says nothing about the application; no submitted value is in a URL, cookie or log. If the receipt cannot be stored after a backend success the answer is "can't confirm"; sending the same loaded form again returns the first result and stores nothing new.
- **Two answer shapes.** A plain form post gets a 303 to `?sent=1` or `?error=fields|resent|full|service`. The page's script sends `Accept: application/json` and gets `{ok:true,next}` or `{ok:false,code,retryable,fieldErrors?}` (400 fields, 409 resent, 429 full not retryable, 502 service), so it can keep what was typed. `fieldErrors` names only the seven visible fields and consent, each `invalid`; nothing submitted is echoed.
- Operator: `MERQLOOM_SUPPLIER_ACTION=list|show|contacted|accept|decline` with `medusa exec ./src/scripts/supplier-application.ts`, plus `MERQLOOM_SUPPLIER_ID` and `MERQLOOM_SUPPLIER_REVISION`. Steps: received → contacted → accepted or declined; received → declined.

## Limits

- At 320px with 200% text the large heading breaks inside a word, as the other start pages' headings do. Nothing scrolls sideways.
- A copy that differs in any field is a new application. Once the day's 50 are used, a copy is told to try again later like any new one, although the first one is stored; the wording never claims nothing was saved.
- Without script, the typed values are not kept after a refusal by the server (no submitted value goes into a URL or cookie). Native field checks catch most mistakes before sending. With script, the open page keeps them in memory only.
- A receipt is single use: refreshing the confirmation shows the form again.
- The account menu's "Become a supplier" link is Sonnet's D2b work.
- Restyling is Sonnet's D2 work.
- There is no retention, export or deletion tool. That belongs with the privacy terms.

## Checks · R1 (receipt, refusals, wording, gallery)

Run on 26 December 2026 at `dbd6dd5` (Opus receipt and tests merged with Sonnet's form; the commit after it changes only this record). Same disposable setup as below.

| Check | Result |
|---|---|
| `node --test scripts/dx-p-supplier.test.mjs` | 36 of 36. Red first: 11 failing before receipt.ts and the new route; then the page cases before the form stub. |
| Storefront `tsc --noEmit`, `eslint src/app/start/supplier` | exit 0 |
| Neighbouring offline tests (DX-1, DX-2, DX-2b, DX-3a, DX-A, quote panel) | pass; `public-copy.test.mjs` needs a running app (8 fetch failures in a networkless container) and runs in Foundation CI |
| `node scripts/dx-a-runner.mjs --supplier` | PASS, cleanup verified: migration refusals, upgrade and fresh, off state, route and handler (receipt cookie attributes, one receipt per send, JSON success and refusal, rows), operator command, browser journeys (validation, the four refusals keeping entries, key rotation, a bare `?sent=1` showing the form, real confirmations at 5 widths × 3 themes, refresh not confirming again, no script). Shots `dx-p-shots-76805ceb79a1`; before `dx-p-shots-fe645a8e623f` (448188b). |
| `node scripts/c6-runner.mjs` at `d44efd9` (app code unchanged since but for two messages) | PASS (captures `c6-captures-82f91fea766cb3ec`) |

## Checks · first submission

Run on 26 December 2026 at `52cf104`; the commit after it changes only this record. Node 22.23.4 and pnpm 10.11.1 in disposable containers on internal networks, no published ports, synthetic data only.

| Check | Result |
|---|---|
| `node --test scripts/dx-p-supplier.test.mjs scripts/dx-p-supplier.db.test.mjs` (the second against an empty throwaway PostgreSQL 16, `DXP_DATABASE_SERVER`) | 36 of 36 pass. Red first: the modules were missing; later the gate, and the copy test stored 8 rows where 1 was expected. |
| `pnpm --dir apps/backend typecheck`, `pnpm --dir apps/storefront typecheck`, `pnpm -r lint` | exit 0 (existing lint warnings only) |
| Neighbouring storefront tests (DX-1, DX-2, DX-A, DX-O, quote panel, buyer ownership, product boundary, cart checkout) | 96 of 97. `cart-checkout.test.mjs` needs `apps/storefront/.env.local`, which the container does not have; CI provides it. |
| `node scripts/dx-a-runner.mjs --supplier` | PASS: other database name refused; unmarked database refused; upgrade and fresh migration; off state; route, handler and operator command; browser journeys (keyboard, no script, Back and send again stores one row); 320, 390, 768, 1280 and 1440 in light, dark and system with contrast, 44px targets and no sideways scroll; 200% text in light. |
| `node scripts/c6-runner.mjs` | PASS (captures `c6-captures-f9bb640143afa0ff`) |
| `node scripts/mq401-runner.mjs --group limits` | PASS, group run only (`mq401-results-973d9a2c4ed40b30`) |
| `node scripts/mq401-runner.mjs --group headers` | PASS, group run only (`mq401-results-4dddeb215a53ee62`) |

The two `mq401` groups ran with the feature off, its normal state: they show the three new paths answer 404 privately, not the limit with the feature on. The 16 KB limit with the feature on is checked by the stack proof. The full `mq401` runner was not run.

Screenshots (R1): before `.git/merqloom-handoffs/dx-p-shots-fe645a8e623f` (448188b), after — see the R1 run below.

## Rollback

Revert the pull request. Without the flag nothing changes on any install. A proof database that was migrated keeps its table; `down()` refuses, so applications are not dropped by accident.
