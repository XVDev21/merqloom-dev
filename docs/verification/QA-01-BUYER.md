# QA-01 · buyer journey, end to end (test only)

Base: main `1e3735b` (F4 merged). Test only: no production code, workflow or shared harness file changed. The harness lives on this branch (PR #179); QA-02 takes it from this checkout (no pinned commit, no adapter).

## Run

```
node scripts/qa-01-runner.mjs
```

It needs a clean, committed checkout, Docker and the free shared heavy lock. It builds `HEAD` in a disposable stack (internal network, no published ports, tmpfs PostgreSQL, synthetic issuer), runs `qa-01-browser.js`, and writes `qa-01-shots-<id>/` (screens, `results.json`, `manifest.json`) and `qa-01-gallery-<id>/index.html` to the handoff folder. It removes its containers, network and images and checks they are gone. A product finding is recorded in the gallery and does not fail the command.

The stack script is read from `dx-a-runner.mjs` and the synthetic sign-in wiring from `dx-a-browser.js`; neither is edited. `qa-01.test.mjs` fails if those parts move, and runs offline with the other tests.

## What it walks

- **Account mode, default install** (backend and storefront without the cart-transfer proof): catalog, search, collection filter, product, finishes, invalid quantities in the browser and at the server, a request from another site, add, update, stock limit, remove, reload, cancelled and retried sign-in, sign-up, sign-out, Back, a second shopper on the same and on another device, keyboard, no JavaScript, dark, 200% text and reduced motion.
- **Proof-only cart ownership**: guest cart, line removal, adoption at sign-in, sign-out, Back, another shopper, the owner on another device.

## Results

| Run | Head | Browser steps | Database checks | Status |
|---|---|---|---|---|
| `9388dd4845cd` | `4088d9d` (base `2d87202`) | 46 of 51 | not in the harness then | superseded; the four findings below were its failures |
| `fb44343e821f` | `7d8c20e` | 56 of 57 | 1 of 1 (read-only digest, cart row and lines not yet covered) | informational; one F4 finding, explained below |
| `f718de71925d` | `8d6786d` (fixed head) | 57 of 57 | 2 of 2 (read-only digest covers the cart row and every line; exactly one none lookup) | current |

Orders, payment collections, payment sessions, payments and reservations: 0 before and 0 after in each run. No page errors and no failed requests were recorded in the fixed-head run. Each run removed its containers, network and images, and checked they are gone.

## Findings

| # | Where | What was seen at 4088d9d | Status at 8d6786d |
|---|---|---|---|
| F1 | Default install | After sign-out, the next person in the same browser saw the cart (steps 28, 29). | Resolved: steps 28 and 29 pass (#183, #184). |
| F2 | Default install, public page | At 320 px and 200% text the catalog cut off text (step 40). | Resolved: step 40 passes (#187). |
| F3 | Proof only | Remove was offered, then "This cart is no longer available" (step 45). | Resolved: Remove is not offered; the line stays (#186). Step 45 is the only changed expectation. |
| F4 | Proof only | Sign-in said the cart was saved; a new browser showed an empty cart (step 51). | Resolved: step 51 passes (#191). |

**Explained, not a product bug (run `fb44343e821f`).** The step "Retrieved on a second browser" showed "Cart temporarily unavailable" for the owner. The F4 read-only fixture makes a guest cart a second cart of the owner, who already has an adopted cart. The owner then has two open owned carts, so the lookup answers ambiguous, and the page shows unavailable. The rule is intended: the lookup never picks one of two carts. The step now runs before the fixture, where the owner has one cart. The ambiguity rule itself is covered offline in `f4-cart-lookup`; an end-to-end step for it, after the fixture, is a later option and is not in this document's runs.

**Observations, not counted:** account mode reports a cancelled sign-in as "Sign-in could not be completed"; at 320 px and 200% text the product facts break inside words; at 320 px and 200% text the cart's item subtotal breaks as "PHP 450.0 / 0" (step 38 passes its own check, "no text cut off", so this is a layout observation, screenshot `account-38` in run `f718de71925d`); the product page's test-mode notice speaks of placing orders in a mode that places none.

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

## Step mapping, QA-03 (all 51 original steps, recorded run `9388dd4845cd` at `4088d9d`, current run `f718de71925d` at `8d6786d`)

Each original step is listed once. "unchanged" keeps the step's title and expectation. "changed" changes the expectation, and the fix that justifies it is named. Steps 28, 29, 40 and 51 failed at `4088d9d` with unchanged expectations; they pass at `8d6786d` through the fix named. Step 45 is the only changed expectation: with the proof on, Remove is no longer offered, so the check looks for that and for the line staying as it was.

| # | Step | Status | Fix (PR, commit) | Evidence |
|---|---|---|---|---|
| 1 | Catalog | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 2 | Search | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 3 | Search with no match | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 4 | Collection filter | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 5 | Unknown collection | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 6 | Product page | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 7 | Choose Walnut | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 8 | Unknown finish in the address | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 9 | Unknown product | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 10 | Quantity "0" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 11 | Quantity "7" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 12 | Quantity "1.5" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 13 | Quantity "" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 14 | Server refuses quantity "7" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 15 | Server refuses quantity "abc" | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 16 | Request from another site | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 17 | Add two Walnut | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 18 | Raise to three | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 19 | More than the stock | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 20 | Add a Natural too | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 21 | Remove the Natural | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 22 | Cart survives a reload | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 23 | On to the account | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 24 | Cancelled sign-in | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 25 | Retry and sign in | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 26 | Sign out | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 27 | Back after sign-out | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 28 | Cart after sign-out, same browser | unchanged | F1 #183 `d1d4e8c`, #184 `4cc22c7` | failed at 4088d9d; passes at 8d6786d (run f718de71925d) |
| 29 | Second shopper, same browser | unchanged | F1 #183 `d1d4e8c`, #184 `4cc22c7` | failed at 4088d9d; passes at 8d6786d (run f718de71925d) |
| 30 | Second shopper, another device | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 31 | Create an account | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 32 | Keyboard only | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 33 | Without JavaScript: search and add | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 34 | Without JavaScript: update and sign in | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 35 | Dark, 320px: cart | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 36 | Dark, 320px: product | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 37 | Dark, 320px: catalog | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 38 | 200% text, 320px: cart | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 39 | 200% text, 320px: product | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 40 | 200% text, 320px: catalog | unchanged | F2 #187 `9a50e64` | failed at 4088d9d; passes at 8d6786d (run f718de71925d) |
| 41 | Reduced motion: cart | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 42 | Reduced motion: product | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 43 | Reduced motion: catalog | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 44 | Guest cart | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 45 | Remove a line with the proof on | changed | F3 #186 `af469ea` | failed at 4088d9d; passes at 8d6786d (run f718de71925d) |
| 46 | Sign in carries the cart | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 47 | Owned cart on the cart page | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 48 | Sign out, then Back | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 49 | Cart page after sign-out | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 50 | Another shopper, same browser | unchanged | — | passes at 8d6786d (run f718de71925d); passed at 4088d9d |
| 51 | Owner returns on another device | unchanged | F4 #191 `1e3735b` | failed at 4088d9d; passes at 8d6786d (run f718de71925d) |

The six F4 rule steps are not part of these 51 and are listed in the next section.

## F4 rules, QA-03 (six new steps, reported apart from the 51)

Run with the proof on, after the ownership phase, in two phases. The setup phase keeps a guest cart (Walnut x1) in its browser. The runner then applies `foreignFixtureSql`: it makes that most recent guest cart a foreign-owned pointer, taking the owner of an owner cart that has a transfer intent. The rules phase reads the kept browser.

| Step | Rule (F4, #191) |
|---|---|
| Foreign pointer: signing in does not show the foreign cart | a signed-in shopper on a foreign pointer sees no owner details and no line |
| Foreign pointer fenced | the cart page shows "Cart temporarily unavailable", with no line and no owner details |
| Add is blocked while the lookup is unavailable | the Add from the product page is refused: `/store/cart?error=account`, no line |
| Try again is read-only | Try again returns to the account and transfers nothing |
| Add is allowed after Try again answered none | the next Add lands and shows Walnut x1, ₱520.00 |
| Retrieved on a second browser | the owner in a new browser sees "Saved to your account" and no quantity input. It runs in the setup phase, before the fixture (see below) |

Read-only is also checked in the database, as a separate check reported in `dbChecks` of the results file: the foreign cart's row (customer, completion, deletion, channel, currency) and every line, deleted ones included, have the same digest before and after the rules.

**Dependency and stop.** The fixture needs an owner cart with a transfer intent from the ownership phase and a guest cart with a line. If either is missing the runner stops with a message and no result. That is a harness setup failure, not a product finding.

**Runs.** Run `fb44343e821f` (7d8c20e): five of six passed; the retrieved step failed for the reason below. Run `f718de71925d` (8d6786d): all six pass, and the database checks pass.

**Why the retrieved step runs before the fixture.** After the fixture the owner has two open owned carts, so the lookup answers ambiguous and the page shows unavailable. That is the intended rule (never pick one of two), so the step checks the owner's single cart first. The end-to-end ambiguity check is a later option.

**Premise of the retry step.** Before the Add after Try again, the account must show `data-saved-cart="none"` and "Your account has no saved cart.". If it does not, the step fails without adding. The database checks also count exactly one none lookup in the rules phase, from the backend log.

## Running

A run prints one PASS or FINDING line per browser step and per database check, then `Journey complete: x/y steps pass. Database checks a/b pass.` A failing or uncomputed database check sets a failing exit code; a browser finding is recorded in the gallery and does not fail the command.

`QA_MODES` may name a subset of the phases `account, ownership, saved-cart-setup, saved-cart`. QA-02 sets `QA_MODES=account,ownership`, so its run is the same two phases as before. A default QA-01 run takes all four.
