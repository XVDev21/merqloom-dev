# MQ-401-1 · Runner evidence

Lane MQ-401-1-T. Contract: [MQ-401-1-HARDENING.md](../handoffs/MQ-401-1-HARDENING.md). Base `225cdf0` (app code identical to `f755f44`; the only difference is the contract file). Disposable synthetic data only. Nothing here closes MQ-401.

## Inputs

| What | Commit |
| --- | --- |
| Expectations on the unfixed app | `0fc2050`, `1937a84` |
| Fixes under test (MQ-401-1-S, PR #155) | `70c76c6` |
| Combined head | `baa4da4` (this branch with `70c76c6` merged in) |

Commits after `baa4da4` add only this note.

## Results on the combined head

| Run | Result |
| --- | --- |
| `node scripts/mq401-runner.mjs` | Exit 0: limits, headers (main and plain profiles), restore, performance. Leak check: 32 markers, none in any log or result. Cleanup verified |
| `node scripts/mq401-runner.mjs --red` | Exit 0: limits and headers fail when the recorded gaps are ignored. Cleanup verified |
| `node scripts/c6-runner.mjs` | Exit 0: C4-0 and C5b-0 regressions, lint, typecheck, build, API groups, browser rehearsal (journeys 9, states 9, stock 1, restart 1, late 2, fail 2, off 1; no failures). Leak check: 57 markers, none in any log. Cleanup verified |
| `node scripts/mq401-1-mq302.mjs` | Exit 0: "PASS MQ-302 demo", both orders through to shipped. Cleanup verified |
| `node --test scripts/mq401-1-fixes.test.mjs` (Node 22.23.4, image built from `HEAD`, no network) | 35 pass, 0 fail. No runner or CI script includes this file |

Lint reports no errors. Its warnings (five in the backend, one in the storefront's `appearance.tsx`) are in files that neither lane changes.

## Red first

The final limits table, run on the unfixed app (`225cdf0` plus this lane's test scripts from `baa4da4`, a temporary local commit), fails with 10 mismatches: over, chunked over and 6 MB on each of the three handlers (303, expected 413), and the merchant server action at 70 KB (200, where 413 is the fixed value and 500 the recorded residual). Leak check: 10 markers, none found. Cleanup verified.

The headers table on the unfixed app (`1937a84`, unchanged since) reports 53 mismatch lines: 51 in the main profile and 2 in the plain profile. Public catalog rows pass.

## Measured after the fixes

| Row | Value |
| --- | --- |
| Cart, checkout, buyer sign-in handlers: just under 16 KB, declared and chunked | 303, accepted as before |
| Same: just over 16 KB declared, 32 KB chunked, 6 MB | 413, `private, no-store` |
| Merchant server action: 50 KB / 70 KB / 1.5 MB | 200 / 500 / 500 |
| Anonymous `/store` and `/auth` 401s, `/merchant/applicant` 401 | `private, no-store` |
| Anonymous `/admin` 401 | No private header |
| `/store/products`, `/store/regions` | No private header |

## Residuals

| Gap | State |
| --- | --- |
| G-W2-2 | The limit is explicit and an over-limit action is refused. It answers 500, which is Next's behaviour (contract ruling). Recheck on each Next upgrade |
| G-W3-5, anonymous `/admin` 401 only | Medusa's admin `authenticate` answers before the project middleware runs, so the header is absent. Signed-in `/admin` answers carry it |
| G-W2-3 | Request rate: not limited. Out of scope (ingress) |

A15 and A18 stay "not exercised".

## Runner changes

- The headers group also runs the plain `small` profile, to reach buyer sign-in switched off (404).
- Profile and source steps now stop the forwarder on port 8000. Without this, the group after `headers` failed with `EADDRINUSE`, which the first combined run showed in restore and performance.
- The red control runs limits and headers.

## MQ-302 wrapper

`scripts/mq401-1-mq302.mjs` differs from the MQ-302 operator steps in three ways: the image is built from `HEAD` with no source mounted, Chromium and `playwright-cli` are baked into it, and the network is internal. `scripts/mq302-demo-browser.js` is unchanged.

## Rollback

Revert the pull request. It changes test and proof scripts and this note only; the fixes roll back with PR #155.
