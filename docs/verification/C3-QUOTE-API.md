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

## Combined C3 acceptance

**Command:** `node scripts/c3-runner.mjs --combined` at the local merge `f8708b204ad7570b9a9c1224b0a95ae657de4560`. All three heads sit on the Amendment 1 head `c6669b7`:
- C3-S `328d5c1` (this branch);
- C3-U `7f3114d` (Sonnet);
- C3-I `ff5ad21`.

**Result:** exit 0. Cleanup verified. Captures in `.git/merqloom-handoffs/c3-captures-b1496f1a1d52b56b`.

| Stage | Result |
| --- | --- |
| Prepare | Lint: backend and storefront, 0 errors; only existing warnings in older fixture scripts and `appearance.tsx`. Typecheck: backend and storefront pass. `merchant-quote-read` 8/8. `merchant-quote-panel` 36/36. Built-module rules. Both production builds. |
| C3-S producer stages | All of Run 1, repeated. |
| Fresh install | Marker set and migration applied; backend with the proof on; pass-through fault proxy and control endpoint started; storefront with the proof on. |
| `public-copy` | The Platform page, every destination on it, and the help entry links, against the built storefront. |
| Browser (Playwright CLI, Chromium) | All ten phases of `scripts/platform-browser.js`, in order: `platform-off`, `platform-on`, `quote-journey`, `quote-outcomes`, `quote-limit`, `quote-uncertain`, `quote-conflict`, `quote-expiry`, `quote-service` (storefront flag only), `quote-revoked`. |
| Leak check | 86 synthetic markers in no backend, migration, storefront or proxy log. No request key in the backend log. |

**How the browser part ran:**
- The browser shares the worker's internal network namespace.
- The storefront reaches the backend through the proxy. The proxy can lose a reply after the commit, delay a request by 5 s, or answer 503 before the backend, once per request.
- The control endpoint creates synthetic applicants, runs the real operator command, moves the rolling window in the disposable database, expires sessions, revokes access, and reports the retry-record TTL.

**Iterations before acceptance:** `--combined --browser-only` iteration runs (never acceptance evidence) and five earlier full runs found these, each fixed before this run:
- Sonnet's own spec issues: timing, a locator, the placeholder select, the validation target, and the wait for the server-action redirect.
- Two real interface bugs in C3-U:
  - the wordmark overflowed at 320 px with 200 % text;
  - the onboarding card hid the limit after a closed request.
- One interpretation, agreed with Sonnet: when the follow-up read after a lost reply shows the request, the page shows the status and clears the retry record. The uncertain retry applies when the read shows no request.

## Final combined acceptance (after review)

**Command:** `node scripts/c3-runner.mjs --combined` at the local merge `cbb0be6b923e69d72c10c6d6bed8f91d619519aa`. All three heads sit on `c6669b7`:
- C3-S `3e3df96` (review fixes N1, N3, N4);
- C3-U `72d61f0` (the no-JavaScript skip is now a finding);
- C3-I `ff5ad21`.

**Result:** exit 0. Cleanup verified. Captures in `.git/merqloom-handoffs/c3-captures-b8ea49dd8ce7b02e`.

**Stages:** the same as the run above.
- Prepare: lint with 0 errors, typechecks, read 8/8, panel 36/36, both builds.
- Every C3-S producer stage, including the new N1 assertion.
- `public-copy`.
- All ten browser phases.
- Leak check: 86 markers, none in any log.

**No-JavaScript journey:** `quote-journey` now fails if the runner can't open a context with scripting off. Its pass is direct evidence that the no-JavaScript submit and withdraw ran. Earlier runs only logged a skip in that case.

**N1 red baseline:** `node scripts/c3-runner.mjs` at `12a8b27` (test only). The operator subtest failed exactly on "no-response ... needs a contacted request", and nothing else failed. Cleanup verified.

## Review decisions (Sonnet's review of #115, `20261223-C3-S-SONNET-REVIEW.md`)

| Note | Decision |
| --- | --- |
| N1 | Accepted. `close` with `no-response` is allowed only from `contacted`, because the contract defines it as the merchant not answering the operator's contact. From `open`, the command answers `invalid` and writes nothing. Test first. |
| N2 | Kept by design. Replaying a submission key after its request has closed returns the original result, `{id, status:'open'}`, which is the contract's idempotent replay. The storefront then reads the real status. |
| N3 | Accepted. `readView` computes `canRequest` and `nextAt` on the database clock, the same clock `submitRequest` enforces the limit with. |
| N4 | Accepted. A comment now records that the marker check is cached per process, positive or negative, and that only failed queries are retried. |

## Limits

- Browser behaviour, the storefront actions, the uncertain-outcome retry and the Platform page are C3-U and C3-I evidence.
- The 24-hour window is exercised by moving the stored `created_at` in the disposable database. No real time passes.
- The withdraw race uses the operator command's real process start, so in practice the HTTP withdraw usually wins. The test proves that exactly one wins, whichever it is.
- No email is sent. Operator replies happen outside Merqloom under the open D3 decision.
