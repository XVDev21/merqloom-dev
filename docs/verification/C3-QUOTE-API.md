# C3-S · Quote request producer verification

- **Contract:** [C3-PLATFORM.md](../handoffs/C3-PLATFORM.md) with Amendment 1, plus the [examples](../handoffs/C3-PLATFORM.json).
- **Lane:** Opus C3-S on `feat/c3-quote-api`.
- **Runner:** `scripts/c3-runner.mjs`, with a disposable internal network, no published ports, tmpfs PostgreSQL 16, Redis 7 and synthetic identities only.

## What exists

| Part | Behaviour |
| --- | --- |
| Gate | Requires `MERQLOOM_C3_QUOTE_PROOF=yes` and the database-level marker `merqloom.c3_quote=enabled` (setrole 0) on `mq_c2_setup`. Without both, every quote route is an empty private 404 before authentication. medusa-config refuses the flag on any other database. |
| Migration | Creates `merchant_quote_request` only on the marked proof database. A partial unique index allows one active request per applicant. Down is refused, so history is preserved. |
| GET `/merchant/applicant/quote-request` | Returns `none`, `open`, `contacted` or `closed`. `none` and `closed` carry a fresh `requestKey`, `canRequest` and `nextAt`. GET never writes. A revoked applicant gets 403. |
| POST `/merchant/applicant/quote-request` | Exact keys and field codes. The key is looked up first: the same submission replays its original result, and a different one returns `REQUEST_REUSED`. Then `ALREADY_OPEN`, then `TOO_MANY` (three requests in any rolling 24 hours, withdrawn ones included). Success returns `{id, status}` only. |
| POST `.../withdraw` | Requires the exact revision: `REVISION_CONFLICT`, `CLOSED`, or `NOT_FOUND` for an unknown or foreign request. |
| Operator command | `src/scripts/merchant-quote.ts`, deployment shell only.<br>• `list` shows no contact data.<br>• `show` includes the account address and whether it is verified.<br>• `contacted` and `close` need exact revisions, and an exact repeat is safe.<br>• The operator cannot withdraw on the merchant's behalf. |
| Concurrency | Every write for one applicant is serialised by a transaction-scoped advisory lock. The partial unique index is the backstop. |
| Stored data | A row outside the contract fails closed with 503 and no data. |

## Runs

| Run | Inputs | Result |
| --- | --- | --- |
| Red baseline | `node scripts/c3-runner.mjs --red` at `d37e8fd` (tests and runner only) | Exit 0. The api stage failed as required: credentials, none, concurrency, operator, withdraw race, rolling limit and revoked all failed against the absent routes. Cleanup verified. |
| Run 1 | `node scripts/c3-runner.mjs` at `090f3d5` | Exit 0. See the stages below. Cleanup verified. |

**Run 1 stages:**
- **Prepare:** backend lint (0 errors; 5 existing warnings in older fixture scripts), backend typecheck, the shared example check and the built-module rules.
- **Absent by default:** no table and no migration record.
- **Closed:** an empty private 404 for GET, HEAD and POST on both routes, with and without a token, including malformed and oversized bodies. This held with the proof off, and with the flag on but no marker.
- **Migration:** refused without the marker, then applied once marked.
- **Configuration refusal:** another database, a non-PostgreSQL URL, and `mq_c3_quote`.
- **Producer suite:** 13 subtests.
  - Credentials and HEAD.
  - Waiting `none`.
  - Validation, including 413 and malformed JSON.
  - Submit with normalisation, replay, reuse, `ALREADY_OPEN` and cross-applicant keys.
  - Six simultaneous first submissions, which converge on one.
  - Operator list, show, stale revision, repeat, contacted and close.
  - Withdraw.
  - A withdraw racing the operator.
  - The rolling limit with the `nextAt` value, and recovery after the window passes.
  - Assigned, then revoked.
  - Unsafe stored rows give 503.
  - No native data changed.
- **Disabled again:** stored requests preserved and every route closed.
- **Leak check:** 68 synthetic markers (names, summaries, notes and email addresses) appear in no backend or migration log, and no request key appears in the backend log.

## Limits

- Browser behaviour, the storefront actions, the uncertain-outcome retry and the Platform page are C3-U and C3-I evidence.
- The 24-hour window is exercised by moving the stored `created_at` in the disposable database. No real time passes.
- The withdraw race uses the operator command's real process start, so in practice the HTTP withdraw usually wins. The test proves that exactly one wins, whichever it is.
- No email is sent. Operator replies happen outside Merqloom under the open D3 decision.
