# QA-01 · buyer journey, end to end (test only)

Base: main `2d87202`. No production code, workflow or shared harness file changed.

## Run

```
node scripts/qa-01-runner.mjs
```

It needs a clean, committed checkout, Docker and the free shared heavy lock. It builds `HEAD` in a disposable stack (internal network, no published ports, tmpfs PostgreSQL, synthetic issuer), runs `qa-01-browser.js`, and writes `qa-01-shots-<id>/` (screens, `results.json`, `manifest.json`) and `qa-01-gallery-<id>/index.html` to the handoff folder. It removes its containers, network and images and checks they are gone. A product finding is recorded in the gallery and does not fail the command.

The stack script is read from `dx-a-runner.mjs` and the synthetic sign-in wiring from `dx-a-browser.js`; neither is edited. `qa-01.test.mjs` fails if those parts move, and runs offline with the other tests.

## What it walks

- **Account mode, default install** (backend and storefront without the cart-transfer proof): catalog, search, collection filter, product, finishes, invalid quantities in the browser and at the server, a request from another site, add, update, stock limit, remove, reload, cancelled and retried sign-in, sign-up, sign-out, Back, a second shopper on the same and on another device, keyboard, no JavaScript, dark, 200% text and reduced motion.
- **Proof-only cart ownership**: guest cart, line removal, adoption at sign-in, sign-out, Back, another shopper, the owner on another device.

## Result at 4088d9d

46 of 51 steps pass. Orders, payment collections, payment sessions, payments and reservations: 0 before and 0 after. No console errors or failed requests. Run `9388dd4845cd`.

## Findings

| # | Where | What was seen | Steps |
|---|---|---|---|
| F1 | Default install | After sign-out, the next person in the same browser sees the cart, and a second shopper's account page shows it. Account mode never ties the cart to an account, so it stays with the browser. Whether to clear it at sign-out is an owner decision. | account-28, 29 |
| F2 | Default install, public page | At 320 px with 200% text, the catalog cuts off "The desk collection", its paragraph and "Desk accessories". Text size is set on the root element, as in earlier checks. A fix changes a locked public page. | account-40 |
| F3 | Proof only | The backend refuses line removal (`middlewares.ts`, line-item `DELETE`), but the cart still offers Remove and then says "This cart is no longer available". The line stays. | ownership-02 |
| F4 | Proof only | Sign-in says the cart is saved to the account; the same shopper in a new browser sees "Your cart is empty". | ownership-08 |

Observations, not counted: account mode reports a cancelled sign-in as "Sign-in could not be completed"; at 320 px and 200% text the product facts break inside words; the product page's test-mode notice speaks of placing orders in a mode that places none.

## Not covered

Commercial USD account mode; expiry and receipt privacy (the `c1-*` browser specs below still have no runner); a real sign-in provider; browsers other than Chromium; a five-width, three-theme matrix, since nothing visual changed.

## Buyer specs before this task

| Spec | Run by |
|---|---|
| `dx-a-browser.js`, `dx-2-browser.js`, `c6-browser.js` | their runners |
| `c1-buyer-ownership-browser.js` | by hand, with `c1-buyer-ownership.test.mjs` for its issuer |
| `c1-account-usd`, `c1-entry`, `c1-expiry-inflight`, `c1-quiet-expiry`, `c1-receipt-privacy` browser specs, `cart-checkout-browser-smoke.js`, `mq104-store-browser.js` | by hand only; no runner |

## Harness errors found and fixed during the task

The first run (45 of 50) gave the account-mode steps a backend with the proof on, which produced a false "Remove is broken" on a default install. It also toggled an open filter panel shut, expected the word "cancelled", and passed a 200% view that had cut-off text. Its results are superseded.

## Rollback

Revert the pull request.

## Step mapping, QA-03 (all 51 original steps, run `9388dd4845cd` at `4088d9d`)

Each original step is listed once. "unchanged" keeps the step's title and expectation. "changed" changes the expectation, and the fix that justifies it is named. Steps 28, 29, 40 and 51 failed at `4088d9d` with unchanged expectations; they are listed with the fix that now makes them pass, and are not rerun here. Their pass depends on the fix's own merge evidence, not on a new run of this document.

| # | Step | Status | Fix (PR, commit) | Evidence |
|---|---|---|---|---|
| 1 | Catalog | unchanged | — | recorded pass at 4088d9d |
| 2 | Search | unchanged | — | recorded pass at 4088d9d |
| 3 | Search with no match | unchanged | — | recorded pass at 4088d9d |
| 4 | Collection filter | unchanged | — | recorded pass at 4088d9d |
| 5 | Unknown collection | unchanged | — | recorded pass at 4088d9d |
| 6 | Product page | unchanged | — | recorded pass at 4088d9d |
| 7 | Choose Walnut | unchanged | — | recorded pass at 4088d9d |
| 8 | Unknown finish in the address | unchanged | — | recorded pass at 4088d9d |
| 9 | Unknown product | unchanged | — | recorded pass at 4088d9d |
| 10 | Quantity "0" | unchanged | — | recorded pass at 4088d9d |
| 11 | Quantity "7" | unchanged | — | recorded pass at 4088d9d |
| 12 | Quantity "1.5" | unchanged | — | recorded pass at 4088d9d |
| 13 | Quantity "" | unchanged | — | recorded pass at 4088d9d |
| 14 | Server refuses quantity "7" | unchanged | — | recorded pass at 4088d9d |
| 15 | Server refuses quantity "abc" | unchanged | — | recorded pass at 4088d9d |
| 16 | Request from another site | unchanged | — | recorded pass at 4088d9d |
| 17 | Add two Walnut | unchanged | — | recorded pass at 4088d9d |
| 18 | Raise to three | unchanged | — | recorded pass at 4088d9d |
| 19 | More than the stock | unchanged | — | recorded pass at 4088d9d |
| 20 | Add a Natural too | unchanged | — | recorded pass at 4088d9d |
| 21 | Remove the Natural | unchanged | — | recorded pass at 4088d9d |
| 22 | Cart survives a reload | unchanged | — | recorded pass at 4088d9d |
| 23 | On to the account | unchanged | — | recorded pass at 4088d9d |
| 24 | Cancelled sign-in | unchanged | — | recorded pass at 4088d9d |
| 25 | Retry and sign in | unchanged | — | recorded pass at 4088d9d |
| 26 | Sign out | unchanged | — | recorded pass at 4088d9d |
| 27 | Back after sign-out | unchanged | — | recorded pass at 4088d9d |
| 28 | Cart after sign-out, same browser | unchanged | F1 #183 `d1d4e8c`, #184 `4cc22c7` | failed at 4088d9d |
| 29 | Second shopper, same browser | unchanged | F1 #183 `d1d4e8c`, #184 `4cc22c7` | failed at 4088d9d |
| 30 | Second shopper, another device | unchanged | — | recorded pass at 4088d9d |
| 31 | Create an account | unchanged | — | recorded pass at 4088d9d |
| 32 | Keyboard only | unchanged | — | recorded pass at 4088d9d |
| 33 | Without JavaScript: search and add | unchanged | — | recorded pass at 4088d9d |
| 34 | Without JavaScript: update and sign in | unchanged | — | recorded pass at 4088d9d |
| 35 | Dark, 320px: cart | unchanged | — | recorded pass at 4088d9d |
| 36 | Dark, 320px: product | unchanged | — | recorded pass at 4088d9d |
| 37 | Dark, 320px: catalog | unchanged | — | recorded pass at 4088d9d |
| 38 | 200% text, 320px: cart | unchanged | — | recorded pass at 4088d9d |
| 39 | 200% text, 320px: product | unchanged | — | recorded pass at 4088d9d |
| 40 | 200% text, 320px: catalog | unchanged | F2 #187 `9a50e64` | failed at 4088d9d |
| 41 | Reduced motion: cart | unchanged | — | recorded pass at 4088d9d |
| 42 | Reduced motion: product | unchanged | — | recorded pass at 4088d9d |
| 43 | Reduced motion: catalog | unchanged | — | recorded pass at 4088d9d |
| 44 | Guest cart | unchanged | — | recorded pass at 4088d9d |
| 45 | Remove a line with the proof on | changed | F3 #186 `af469ea` | failed at 4088d9d (Remove offered, then no longer available) |
| 46 | Sign in carries the cart | unchanged | — | recorded pass at 4088d9d |
| 47 | Owned cart on the cart page | unchanged | — | recorded pass at 4088d9d |
| 48 | Sign out, then Back | unchanged | — | recorded pass at 4088d9d |
| 49 | Cart page after sign-out | unchanged | — | recorded pass at 4088d9d |
| 50 | Another shopper, same browser | unchanged | — | recorded pass at 4088d9d |
| 51 | Owner returns on another device | unchanged | F4 #191 `1e3735b` | failed at 4088d9d |

Fixes: F1 sign-out leaves no cart (#183, #184); F2 catalog at 320 px and 200% text (#187); F3 proof-only Remove (#186); F4 saved cart on another browser (#191). Step 45 is the only changed expectation: with the proof on, Remove is no longer offered, so the check looks for that and for the line staying as it was.
