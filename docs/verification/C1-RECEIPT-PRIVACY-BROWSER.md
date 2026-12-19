# C1-P1-T · receipt privacy browser journeys

Disposable synthetic data only. No live provider, no published port, both Docker networks internal.

## Setup

The stack is the one in [C1-S2C.md](C1-S2C.md), with these differences:

- Backend: binding proof on, **cart transfer proof off** (the transfer guard blocks direct completion).
- Storefront: the S2c variables, `APP_BASE_URL=http://127.0.0.1:8000`, `MEDUSA_BACKEND_URL=http://127.0.0.1:9100`, with
  `node scripts/c1-buyer-ownership.test.mjs hold http://backend:9000` beside it.
- The browser runs in its own container sharing the storefront's network namespace (Chromium plus
  `@playwright/cli` 0.1.24), so the storefront stays on loopback and nothing is published.
- Synthetic stock is raised to 500; the seeded quantity runs out after six test orders.

`scripts/c1-receipt-privacy-browser.js`, one case per run. Between `expiry-arm` and `expiry-probe`:
`node scripts/c1-buyer-ownership.test.mjs fixture expire`. `fixture records` (needs `FIXTURE_DB`) prints surviving
records and native order counts without identities or contents.

The expiry case uses one buyer, order and browser state per first route (cart, checkout, account, confirmation before and
after completion, and cart then account), because the first visit clears the server link. The sign-in cookie is left
alive on purpose, and a fresh guest must be able to add to the cart afterwards.

## Results, 19 December 2026

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Candidate `3516866cae923759ffdd126b74ca01b7df8574c7`
(PR #72), from `git archive` with only the three reserved test files overlaid.

| Case | Base | Candidate |
|---|---|---|
| Never-signed-in guest recovers, including through the logout route | pass | pass |
| Signed-in buyer who stays signed in recovers | pass | pass |
| Logout during an uncertain order | **5 leaks** | pass |
| Expiry during an uncertain order | **8 leaks** | **2 leaks** (below) |
| Logout while completion is in flight | **6 leaks** | pass |

Base leaks: anonymous and replayed cookies saw the pending status on the cart and the items on checkout; a forged
completion post from a replayed jar produced a receipt; after late completion the departing tab and a later anonymous
visitor saw the confirmation. Orders were never duplicated, and records survived on the candidate.

The first version of the in-flight case awaited the click and therefore logged out after completion. Its single leak was
a false positive and is not counted. The case now proves the completion was held.

## Retest on `05d7cb5661f90865daafe3ec17dc499953ddf6ff`

Tests at `7f970f383454c7e7b6731b009060cd3afffeffe8`, same method. The table above is the first candidate, `3516866`.

| Case | Base `8e55079` | Candidate `05d7cb5` |
|---|---|---|
| Guest control, uninterrupted recovery | pass | pass |
| Logout, late completion | red (5 and 6 leaks) | pass |
| Per-route expiry with a fresh guest add | **38 leaks** | pass |

On the candidate the expiry case passes with the sign-in cookie left alive, so both earlier findings are resolved.
Orders were never duplicated and linked records survived.

Ownership journeys on the candidate all pass. Review decided that an expired cart keeps "Cart unavailable", distinct
from an empty one, so only the `expired` phase changed: it checks that heading, the expiry explanation, "Start a new
cart" and no prior buyer data, a direct add from a product page in a copy of the browser, that reset reaches an empty
guest cart, and that buyer B sees nothing. That phase was rerun on `05d7cb5` and passes; the other phases are from the
run above, with the same application code. On `8e55079` the cart would read as empty; the changed phase was not run there.

## Limits

The base expiry figure comes from the per-route version of the case. No expiry while a completion is in flight; no real SDK expiry (the server link is edited); no screen reader, no-JS or
width pass for these cases; hosted CI does not run these specs. The privacy cases stop probing an order once a page
has discarded it, so later probes in the same run can pass trivially.
