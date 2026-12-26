# QA-01 · buyer journey, end to end (test only)

Base: main `2d87202`. No production code, workflow or shared harness file changed.

## Run

```
node scripts/qa-01-runner.mjs
```

It needs a clean, committed checkout, Docker and the free shared heavy lock, and takes about 15 minutes. It builds `HEAD` in a disposable stack (internal network, no published ports, tmpfs PostgreSQL, synthetic issuer), runs `qa-01-browser.js`, and writes `qa-01-shots-<id>/` (screens, `results.json`, `manifest.json`) and `qa-01-gallery-<id>/index.html` to the handoff folder. It removes its containers, network and images and checks they are gone. A product finding is recorded in the gallery and does not fail the command.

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
