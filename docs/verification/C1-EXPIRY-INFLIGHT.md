# C1-P2-T · store link expiry during a held order completion

Disposable synthetic data only. No live provider, no published port, both Docker networks internal.
`scripts/c1-expiry-inflight-browser.js` adds to the C1-P1-T journeys, which did not cover expiry while a completion is in
flight. It changes no existing test or application file.

## Setup

The stack is the one in [C1-S2C.md](C1-S2C.md) with the C1-P1-T differences (`C1-RECEIPT-PRIVACY-BROWSER.md`, PR #73):
binding proof on and cart transfer proof off in the backend; storefront on `127.0.0.1:8000` with
`MEDUSA_BACKEND_URL=http://127.0.0.1:9100` and the hold proxy beside it; the browser in its own container sharing the
storefront's network namespace; synthetic stock raised to 500. The hold proxy and issuer come from PR #73's
`scripts/c1-buyer-ownership.test.mjs`, so overlay it on a tree that does not have it.

Cases, one per run, in the order given in the spec header: `control`, then `arm` and `held` with the same `run`. Flush
the disposable Redis before `control` and before `arm`. Repeat `arm` and `held` with `first=/store/cart`,
`/store/checkout`, `/store/confirmation` and `/store/account`, because only the first expired visit can prove that its
route disconnects the browser.

Between `arm` and `held`, move the one linked session's expiry 9 seconds ahead and pass the printed value as `expires`:

```sh
redis-cli --raw eval "local at = tonumber(redis.call('TIME')[1]) + tonumber(ARGV[1]) local n = 0
for _, k in ipairs(redis.call('keys', 'merqloom:checkout:session:*')) do
  if #k == 90 then local v = cjson.decode(redis.call('get', k))
    if v.account then v.account.expiresAt = at redis.call('set', k, cjson.encode(v), 'KEEPTTL') n = n + 1 end end
end assert(n == 1, 'expected one linked session') return at" 0 9
```

The link therefore lapses by the clock while the completion is held for 17 seconds. Forcing `expiresAt` into the past
during the hold would not do: the finishing request saves the session again and would restore it. Redis (which gives
`expires`) and the browser (which checks it) run as containers on one host and share its clock.

Order counts, before and after each case:

```sh
psql -Atc "select count(*), count(distinct cart_id) from order_cart where deleted_at is null"
```

## What the held case checks

While the order is in flight: the four store pages in the expired browser, a replayed completion and the same pages with
a copy of the stale cookies, and a fresh guest add. After the late response: the tab that placed the order, the fresh
guest cart, the pages with the sign-in cookie alive and then removed, replayed cookies and completion, buyer B on the
stale cookie, and another fresh guest add. The spec fails if the link expired before the click was in flight, if the
probes outlasted the hold, or if the completion was not held.

## Results, 20 December 2026

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Candidate `05d7cb5661f90865daafe3ec17dc499953ddf6ff` (PR #72). Both
from `git archive` outside any tracked tree, with the test files of PR #73 (`abbdaab0c2881620b2657f296a81b3f7701c73c2`)
and this spec overlaid. Fresh stack for each.

| Case | Base | Candidate |
|---|---|---|
| Control: held completion, link stays valid, buyer gets the receipt | pass | pass |
| Link expires in flight, cart opened first | **7 failures** | pass |
| Link expires in flight, checkout opened first | **7 failures** | pass |
| Link expires in flight, confirmation opened first | **7 failures** | pass |
| Link expires in flight, account opened first | **7 failures** | pass |

Base failures:

- In flight, expired browser: "Order status pending" on the cart, the item on checkout, the buyer's email on account.
- In flight, copy of the stale cookies: the pending status on the cart and the item on checkout.
- Fresh guest add refused: `?error=busy` in flight, `?error=expired` after completion.

The base late response and later pages showed no receipt.

Native counts (`order_cart`), as printed on each tree: 0 before the control, 1 after it, then 2, 3, 4 and 5 after the
four held runs, with distinct carts equal to orders every time. On the candidate the linked session survived server side as `phase=complete linked=true receipt=true`.

The first version of the spec also flagged the price on the fresh guest's own cart. That was a test error, corrected
before the runs above.

## Limits

One run of each row per tree, after an earlier run of the cart-first row with the same results; this is not a flake
study. The expiry is an edit of the server link's timestamp; the SDK sign-in cookie does not
expire. The candidate disconnects the browser at the first expired page visit, so within one run later
probes of the same browser cookie cannot fail independently; the four first routes cover that. No expiry with
no page visit during the hold, no completion slower than the storefront's 20 second request timeout, and no screen
reader, no-JS or width pass. Hosted CI does not run this spec.
