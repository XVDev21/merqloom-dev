# C2-PUB-U · browser acceptance for publish, versions, restore and the public introduction

Status: **passed in one combined disposable run.** Opus's full run (exit 0, cleanup verified) used harness `162408c`, app `1b640d0` (Astra's C2-PUB-I candidate) and browser `580bc0d` (this branch, the tested head; only this record follows it): C2-I 8/8, C2-P 16/16, P1 23/23 and **publication 15/15** browser phases, with the API stages and all unit tests (this branch's panel test 19/19, Astra's read test) passing in prepare. Captures are private in the handoff directory `c2-pub-captures-e96d1932b31871a7`; none is committed. Earlier iteration runs (run 2: pub-ready findings, fixed by the synthetic-policy sentence and `publication-status.tsx`; run 4: pub-revoke runner sequencing, fixed by a new browser session and a sign-in in the spec) are superseded. Fixture facts from the runner (Opus): Desk Tray `desk-tray` with Natural USD 12.34 and Walnut USD 18.50, five each; Walnut moves to USD 21; `kit-pub-stock-zero` also zeroes Natural; history12 taglines are "Desk collection N" for versions 4 to 12 (1 to 3 come from earlier phases). The `publish-off` storefront profile and the proxy failure modes are covered by `pub-off` and `pub-failures`.

## What runs and where
The spec runs only under Opus's guarded runner (`scripts/c2-integration-runner.mjs`) with `playwright-cli run-code`, one persistent browser session, storefront profile `publish-retail` (account-USD retail plus `MERQLOOM_C2_PUBLICATION_PROOF=yes`). Browsers: **M** the merchant (the main page), **B** a fresh guest context whose cookies are kept in `/work/out/pub-buyer.json` between phases so its Walnut x2 cart survives, and the operator as runner prep only. A "### Result" is a pass; a "### Error" lists the findings.

## Phases and preparation (each starts from `kit-pub-ready`)
| Phase | Prep | What it proves |
| --- | --- | --- |
| pub-gate | policy off | Review opens and shows the saved text; the policy sentence; no publish control and no form; "Not published yet."; products and purchasing described as separate; no raw codes or request internals; versions page says nothing is published; a guest sees no introduction on `/store` |
| pub-ready | policy on | "Synthetic policy approval for testing only." is shown; one publish control with consequence text; publish gives "Version 1 is live." as a status with focus on it; the matching sentence; the guest sees name, tagline and introduction under one `h2`, a single `h1`, and no public cache header |
| pub-selection | policy on | B adds Walnut x2 as a guest and keeps the finish in the URL; M edits the draft and publishes version 2; B reloads: same URL, Walnut still selected, same cart line and total |
| pub-availability | walnut stock 0, new Walnut USD price | PDP says "Out of stock" with no add form; the cart line is preserved; an over-stock update shows the unavailable alert and leaves quantity 2; M's review lists the stock reason, one operator request at most, the live-stays-visible sentence and no publish control; the live introduction is unchanged |
| pub-restore | (state from above) | Restoring version 1 makes version 3 live ("It restores version 1."); the working draft is unchanged; B sees the earlier text, the cart is intact and availability is current; restore is not offered for text already live |
| pub-restore-blocked | policy off | Version detail shows the text and the policy sentence and no restore control; the live introduction is unchanged |
| pub-history | 12 versions | Ten entries 12 to 3, text-free, one "Live now", the limit sentence, "View version 7" accessible name, own-text detail without neighbours, the older version 2 readable (full history is kept), version 13 refused as not found |
| pub-replay | policy on | Back after publishing and submitting again creates no second version (same request id, or no control) |
| pub-stale | policy on | Two tabs: the second publish gives a conflict explanation, no retry control, versions `[2,1]` |
| pub-nojs | policy on | Review, publish, list and detail with scripting off |
| pub-matrix | 12 versions | Review, versions and detail at 320/390/768/1280/1440, light/dark/system, 200% text, reduced motion, overflow, contrast, keyboard focus walk |
| pub-failures | state of pub-matrix (live 12, policy on) | Proxy modes set by the spec: the public read failing in each of 503, malformed, lost and slow keeps the neutral catalog with no banner and no merchant text; overview and detail 503 or malformed give "Publication is temporarily unavailable." with no stale text, control or raw code; a publish and a restore answered 503 (not committed) leave history unchanged as seen from a second tab, then the original request retried from the same page is applied exactly once; a publish and a restore (from a different source, version 6) whose answer is lost after commit return the receipt, one version each (13 to 16) |
| pub-off | storefront `publish-off`, a live version present | Every publication route is an empty 404 (GET, POST, HEAD), the workspace and the preview have no link or form targeting `/onboarding/publish` or below (checked by href, not by text), the guest sees no introduction, data is kept |
| pub-expired, pub-revoke | expire, revoke (last) | Expiry shows no private data or controls; revoke fails closed on all three private routes and the guest loses the introduction |

Every phase also runs the shared Admin matcher and the network check (nothing leaves the storefront, no Admin destination).

## Assumptions made before the first run (all exercised by the run above)
- Astra's pages render my components inside the existing merchant panel, use the routes the components link to, redirect success to a page whose `notice` produces "Version N is live.", and use the existing fail-closed wording "Shop access is unavailable." and "Your session expired.".
- Retail has `/store/desk-tray` with finishes Natural and Walnut (`aria-label` is the finish name), the cart line's button is named "Update" and totals sit in a `strong`.
- The contract-mandated hidden field named `action` works with Next server-action forms with and without JavaScript (confirmed by pub-nojs and the publish phases), and the client status banner (`publication-status.tsx`, the one reserved extra path) takes focus after the server-action redirect (asserted in every publish and restore phase).
- Version detail for a number outside the ten refuses without showing any version text; wording is matched loosely (`cannot be restored|not found|unavailable`).

## Not covered yet
- Slow answers on the private routes and the slow publish (only the slow public read is covered); `pub-env` (Admin origin set versus unset), pending a decision whether it is wanted for publication.
- Revoke-then-regrant is out: revocation is terminal (contract); Opus covers a reopened assignment in disposable SQL.
- Concurrent first publish and the pre-first revoke are backend vectors (Opus).

## Limitations and rollback
Component tests (`scripts/merchant-publish-panel.test.mjs`) pass 19/19 in the pinned image against the contract JSON at base `0a2253a`; `tsc`, `eslint` and the CSS parse are clean on the publish folder. The browser phases ran only in Opus's guarded runner; I ran no browser locally. Roll back by removing the branch; nothing here touches product, price, stock, cart or policy data.
