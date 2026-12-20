# C1-P3-T · store link expiry with nothing touching it during a held completion

Disposable synthetic data only. No live provider, no published port, both Docker networks internal.

C1-P2-T (`C1-EXPIRY-INFLIGHT.md`, PR #75 at `0205a482a009aef39568b27eb789fdf7a302902b`) visits store pages while the
completion is held, and the first such visit disconnects the browser. Here nothing visits, polls or edits anything during
the hold, so the finishing request and the page it lands on are the first to meet the lapsed link.

## Setup

The stack and the redis-cli expiry command are the ones in PR #75's document, with the hold proxy from PR #73's
`scripts/c1-buyer-ownership.test.mjs` (`abbdaab0c2881620b2657f296a81b3f7701c73c2`) overlaid. The link is moved 9 seconds
ahead before "Place test order"; completion is held for 17 seconds. Cases are in the header of
`scripts/c1-quiet-expiry-browser.js`: `arm` then `control`, and `arm` then `quiet`, flushing the disposable Redis before
each `arm`.

The quiet case fails if the request was not sent before the expiry, if the answer did not arrive after it, or if the
completion was not held. It reads the first late page before any other navigation, then: the store pages with the stale
SDK sign-in cookie, replayed completion with a copy of the old cookies, the pages as an anonymous visitor, buyer B on the
stale store cookie, and a fresh guest add in the same browser and in a copy that still holds the SDK cookie. The adds come
last, because a copy of the old cookie can share the server session and its cart would colour the earlier checks.

## Results, 20 December 2026

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Candidate `05d7cb5661f90865daafe3ec17dc499953ddf6ff` (PR #72). Both
from `git archive` outside any tracked tree. A fresh stack for each column.

| | Base | Candidate, run 1 | Candidate, run 2 |
|---|---|---|---|
| Control, link stays valid: receipt shown | pass | pass | pass |
| Request pending before expiry / answered after | 7.4 s / 9.9 s | 8.3 s / 9.1 s | 8.1 s / 9.3 s |
| First late page | No confirmed order in this session | Cart unavailable | Cart unavailable |
| Departed order, identity or receipt shown anywhere | none | none | none |
| Fresh guest add, same browser | **refused** (`?error=expired`) | accepted | accepted |
| Fresh guest add, copy with SDK cookie | **refused** (`?error=expired`) | accepted | accepted |
| Native orders added (control, quiet) | 1, 1 | 1, 1 | 1, 1 |

So without any visit during the hold, base does not show the departed order: the expiry is noticed on the first page
after completion and the session is emptied. What base still gets wrong is that the next add is refused. On the candidate
the session survived server side as `phase=complete linked=true receipt=true`; base kept no cart or receipt.

An earlier version of the spec added from the cookie copy before the privacy checks. On base that cart appeared to the
anonymous visitor and buyer B as prices. It was the test's own item, not the departed order, and the run is not counted.
The candidate passed that version once on each of two stacks.

## Limits

Two candidate runs, one base run; not a flake study. The expiry is an edit of the server link's timestamp and the SDK
cookie does not expire. The first page reached after completion detects the lapse, so later probes of the same cookie
cannot fail independently. No completion slower than the storefront's 20 second request timeout, and no screen reader,
no-JS or width pass. Hosted CI does not run this spec.
