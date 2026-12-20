# C2-I-S · integrated setup runtime proof

Release: C2-I (Astra, 20 December 2026 13:19 UTC, on Xyrel's approval). Writer: Claude Opus. This branch changes only:
- `scripts/c2-integration-runner.mjs`
- `scripts/merchant-setup-integration.test.mjs`
- this record

There is no application change. Base: `b5ddec3c75232146ff8fc688b7c6035476da7c24` (after #84, #86 and #85).

This is disposable readiness evidence only. It is not a commercial sign-off, publication or pilot acceptance.

## Runtime

`node scripts/c2-integration-runner.mjs [--app <sha> --browser <sha>]` runs from a clean checkout and uses only HEAD.

**Candidate checks.** Each candidate must be a full SHA descending from the base. It may change only its reserved paths from the release, and it may not delete any. Only its code files are overlaid, and only inside the disposable worker. The runner prints every overlaid file with its blob hash as the exact inputs.

**Heavy slot.** The runner takes the shared heavy lock atomically, as in the 08:17 rule, and always releases it.

**Isolation.** All resources carry a unique label:
- an internal Docker network with no published ports;
- Postgres 16 on tmpfs, using the `mq_c2_setup` database;
- Redis 7;
- one worker built from the HEAD manifests;
- a browser container that shares the worker's network namespace.

At the end the runner removes the containers (with their volumes), the network and the images, then verifies that none remain.

**Inside the worker (all on 127.0.0.1):**
- Medusa production, built with Admin and started from `.medusa/server` on port 19000. Its flag is `MERQLOOM_C2_SETUP_PROOF=yes`, and the database marker is set by the runner, never the app.
- Next production (`next build`, then `next start`) on port 8000, using the commercial profile, the loopback Admin origin `http://127.0.0.1:19000`, and the storefront flag on or unset per stage.
- A test proxy on port 19100, with its control on 19101. The storefront's `MEDUSA_BACKEND_URL` points at it. It passes every request through unchanged unless a stage selects a rewrite of the setup read. It counts setup reads and records the backend's status and `Cache-Control` for each. The browser's Admin links go to 19000 directly.

**Prepare step.** Migrations and the commercial preflight; storefront lint and typecheck; the panel and (when present) setup-read unit tests; then the backend and storefront production builds. The run fails if the Admin build is missing.

## Interface with Sonnet's browser journey (C2-I-T)

The interface was agreed in personal sessions between Opus and Sonnet on 20 December 2026.

There is one persistent `playwright-cli` session, opened once and run with `/work` as its working folder. For each phase the runner first does its preparation, then calls `goto http://127.0.0.1:8000/onboarding?phase=<phase>` (the register phase uses `/sign-in`), then `run-code --filename=scripts/merchant-setup-integrated-browser.js`. `### Result` means pass. `### Error`, or a missing result, means fail, and the run stops there. Captures in `/work/out/` are copied to `.git/merqloom-handoffs/c2-i-captures-<run>/`. Sonnet redacts and commits them under that owner's own paths.

The synthetic logins exist only in the disposable database: the applicant `merchant@c2.example.test`, registered by the journey through `/start`, and the native Admin user `admin@c2.example.test`, created by the runner with the native invite helper.

| Phase | Runner preparation |
| --- | --- |
| register | Fresh commercial install and the native Admin user only. |
| onboard | The native operator CLI assigns the journey applicant (unnamed, revision 0). |
| setup-down | Seeds a direct USD kit through the Admin API, stocked at a channel-linked location. One component's inventory item is then soft-deleted with SQL while its link stays active. The real backend answers 503; activation still answers 200. |
| recovered | Restores that item. |
| setup-malformed | The proxy returns the setup body with `version: 2`. |
| expired | The proxy returns to pass-through, and every `merqloom:applicant:session:*` key is deleted. |
| off | The storefront restarts with `MERQLOOM_C2_SETUP_PROOF` unset. Same applicant, not revoked. |
| revoked | The storefront restarts with the flag on, then the native operator CLI revokes the applicant. |

A revocation keeps the Store binding, so the browser journey runs on a freshly recreated, re-marked database after the HTTP suite.

## HTTP suite (`merchant-setup-integration.test.mjs`)

The suite renders server HTML through the real storefront. Sessions are created exactly as `enterApplicant` writes them: a random 64-hex cookie naming a Redis key that holds the applicant's real token. The real sign-in is covered by the browser journey.

- **Guard.** It always runs and refuses unless the target is the marked `mq_c2_setup` database inside the worker.
- **on:**
  - Signed-out and waiting visitors make no setup read.
  - The page is `private, no-store`.
  - An unnamed assigned shop shows the checklist before the name form, and `?edit=1` shows the existing form.
  - Each render makes exactly one setup read, and the backend answers `private, no-store`.
  - After saving the name, the next step is Products, with the single validated Admin link.
  - There is no stale cross-user response.
  - Every unexpected setup answer gives the retry page with no checklist, name or Admin links: 404, 503, 500, malformed JSON, version 2, an extra key, a missing key, the wrong step order, a revision mismatch, and a contradictory step.
  - On that retry page, the rail's Sign out form and the "Edit shop name" link to `?edit=1` stay available. No private details are shown: no applicant email, store name, shop name, "Signed in as", "Assigned store" or counts.
  - When the activation read itself fails (proxy 503), the retry page keeps Sign out, offers no name editor, shows none of those details, and makes no setup read.
  - Setup 401 maps to expiry. Setup `unavailable` or `waiting` wins over an assigned activation and suppresses details.
  - A real backend 503 (the incomplete kit) after a good read shows no stale checklist.
  - A malformed cookie, a missing key, an operator token, a customer token or a garbage token each give expiry, with no setup read.
  - During any setup outage (proxy 503, 404, malformed, revision mismatch, unavailable, and the real backend 503), `?edit=1` renders the existing form with the saved name from live activation, private and no-store, with zero setup reads.
  - Ten renders write nothing (table fingerprints and `pg_stat_user_tables`).
- **off:** the existing onboarding, the edit form and the waiting page render, and the storefront makes zero setup reads even with the proxy primed to answer 503.
- **revoke:** native revocation gives unavailable, with no name, checklist or Admin links and no setup read. `?edit=1` also honors the revocation, with no form and no setup read. A repeat stays revoked.

## Evidence

### Accepted candidate: run 7

Command: `node scripts/c2-integration-runner.mjs --app 648574fe9565edd4379742a728ab83fec8cc2209 --browser 3dadb8fc22c0942586da60d917ff456d7988711d`, at harness `191e7368d2e9d35578e21a33b59b887db43dee68`. Exit 0.

**Exact overlaid inputs (blob hashes):**

| Blob | File | Candidate |
| --- | --- | --- |
| `0bf629e` | `apps/storefront/src/app/(merchant)/merchant.module.css` | app |
| `688219d` | `onboarding/name-form.tsx` | app |
| `27520f4` | `onboarding/page.tsx` | app |
| `9e5e5d7` | `session.ts` | app |
| `550d74b` | `scripts/merchant-setup-read.test.mjs` | app |
| `dce3e78` | `scripts/merchant-setup-integrated-browser.js` | browser |

**Results:**

| Step | Result |
| --- | --- |
| Prepare | Migrations, preflight and marker. Storefront lint 0 errors and 1 warning (`setState` in an effect, in a file C2-I does not change). Typecheck passes. `merchant-setup-panel.test.mjs` 8/8 and `merchant-setup-read.test.mjs` 16/16. Backend build with Admin passes (its lint step shows 5 warnings in older files). Storefront `next build` passes. |
| HTTP suite | The guard passes in every stage. on: 9/9 subtests, including the recovery controls and the activation-503 case. off: 1/1. revoke: 1/1. |
| Browser journey (Sonnet's spec) | All 8 phases pass with no findings and no known defects. setup-down and setup-malformed now also use an independently signed-in browser: Sign out and Edit shop name on the failed page, no shop data, 200% text at 320 and 390, and a logged-out revisit. Captures were copied to `.git/merqloom-handoffs/c2-i-captures-a75d2abf5bf9d3a9/`. |
| Cleanup | Containers, network and images removed and verified. Lock released. |

### Earlier runs (same harness design)

| Run | Inputs | Outcome |
| --- | --- | --- |
| 1 | harness `cd0f9ec`, app `8f2962f`, browser `5411773` | Failed on a harness bug: React's `<!-- -->` text separators. Fixed in `b9889bc`. |
| 2 | harness `b9889bc`, same candidates | HTTP suite passes. Browser onboard failed on a non-exact selector in the spec, fixed in `ec95c89`. |
| 3 | browser `ec95c89` | HTTP suite passes. Onboard found a real overflow at 320 px with 200% text (the rail's Sign out). Meanwhile, Opus's review found that `?edit=1` depended on the setup read; Astra fixed it in `a79094b`. |
| 4 | harness `800c855`, app `a79094b`, browser `6a2cdb9` | Exit 0. All stages and phases pass, but the rail overflow was reported as a known defect. |
| 5 | harness `564797a`, app `ac1cb60`, browser `12feaa8` | Rail fixed. The header wordmark overflowed at 320 px with 200% text (365 px). Fixed in `04a9fd6`. |
| 6 | harness `564797a`, app `04a9fd6`, browser `12feaa8` | Clean pass, all stages and phases (captures `c2-i-captures-f48e52e5aa6dfb2d`). Opus's and Sonnet's review then found that the retry page had no Sign out; Astra fixed it in `648574f`. |
| 7 | harness `191e736`, app `648574f`, browser `3dadb8f` | Clean pass, accepted candidate (above). |

## Limits

- Fixtures written with SQL on the disposable database: the incomplete-kit 503 (soft-delete and restore of one inventory item) and the expiry (Redis key deletion).
- Malformed, version, extra or missing key, step order, revision mismatch and contradiction are rewrites by the test proxy, not native backend states.
- Revocation during a read is proven at the API level in C2-S1. Here it is proven between reads only.
- One run. Hosted CI does not run this proof.

Rollback: withhold or revert this isolated branch. Nothing else changes.
