# C1-EDIT-1 · account page for saved-cart quantity edits (U lane)

29 December 2026. Proof-only: it needs the buyer binding, cart transfer and owner edit proofs. Nothing here is enabled by default, and checkout stays closed. Stacked on the S lane server side (`feat/c1-edit-server`, `docs/verification/C1-EDIT-S.md`).

**Status: not accepted.** The real app, its actions and the browser journeys have not been run. Screen approval by the owner is outstanding.

## What the page shows

The server view decides what is known. The panel only renders it.

| View | Amounts | Controls |
| --- | --- | --- |
| Totals verified | Line totals and subtotal | One quantity form per line |
| Totals pending | None; subtotal "Not confirmed" | Quantity forms, Update totals, Check again (a read) |
| Change unconfirmed, same session | None | Check again (asks for the outcome) |
| Change unconfirmed, another device | None, no lines | Check again (a read) |
| Read failed, or a legacy read without confirmed totals | None, no lines | Try again (a read) |
| Sign-in ended | Signed-out panel; nothing about a change | Sign in again |

- The price notice for an adopted cart appears only beside verified totals.
- A refused change on a cart that cannot be changed shows no form.
- The one-time view after a cancelled sign-in is cleared from a fresh read under the session lock, so a render cannot overwrite another tab's saved change. If the lock is held, the view shows again on the next render.
- Quantities always come from the read, never from what was typed.
- The panel is a client component so each form can show its own waiting state: the shared `PendingButton` cannot on a server-action form. The forms post natively without script.

## Checks run

Lockfile-matching dependency image `merqloom-c1-matrix-deps:35f12660730a3139`, `--network none`, on the merged head `9be31d3` (this document is the only later change). Node 22.23.4.

| Check | Result |
| --- | --- |
| `node --test scripts/c1-edit-panel.test.mjs scripts/c1-edit-server.test.mjs` | 33/33 (15 panel, 18 server). The panel tests failed before the component existed, and each later change had a failing test first. |
| Storefront `tsc --noEmit`, `eslint .` | 0 errors. One existing warning in the appearance script. |
| Backend `tsc --noEmit -p .` | 0 errors |
| MQ-401 route inventory tests | 2/2 |
| `auth-01`, `auth-02`, `c1-receipt-privacy`, `dx-a-accounts`, `dx-o-orders`, `f4-cart-lookup` | Passed on `6ec7cb0` (before the inventory merge, which changes only the two MQ-401 test files) |
| `f4-account`, panel and server tests on `72bb06e` | 45/45. `f4-account` had failed 6 of 12 because its stand-ins lacked the panel import, `ownerCartEditView` and `ownedCartState`; the stand-in-only change is `72bb06e` (Astra Addendum C), with no assertion changed. |
| Locked clear of the one-time view (`d7fbcd7`, Astra Addendum D) | Four interleaving tests failed first: a change saved during the render, a newer view, a held lock, and a session signed out, replaced or expired. They run the real page and session store over an in-memory Redis. |
| The same kind of run after merging S `7e8fd24`, with a store-failure test added: panel, server, `f4-account`, `f4-cart-lookup`, `dx-2b-access`, `dx-a-accounts`, `dx-o-orders`, `auth-01`, `auth-02`, `c1-receipt-privacy`, `mq401-1-fixes` | 205/205. Storefront types and lint 0 errors. |
| `dx-2b-access`, `c1-buyer-ownership`, `mq401-1-fixes` | 9/9, 1/1, 35/35 on `9be31d3` |

Render check, static and not the running app: the real `page.tsx`, panel and stylesheets with synthetic views, plus the base page at `e8d1706` for comparison. 399 renders at 320, 390, 768, 1280 and 1440 px in light, dark and system-dark, and at 200% text. No horizontal overflow, text under contrast (lowest 6.76:1), target under 44 px, console error or outside request. Four split amounts, all on the base page at 320 px with 200% text; none on the new views. Rendered on `6ec7cb0`, after the server merge; the page and panel are unchanged since.

## Not run

- `next build` (the shared heavy slot belongs to the Q lane; CI builds this head).
- `scripts/c1-edit-browser.js` (two-tab checks and a `before` capture phase for the base page included): parses, also with the Q lane's login stand-in injected; never run. Its header states what each fixture must do and how results are saved. S lane fixtures are on this branch; the Q lane runner's live browser step is not ready.
- `scripts/c1-edit-browser-image.mjs` builds the browser image once, records its ID and Chromium version and afterwards only verifies it. It refuses to start without a record file. Tested with a fake docker (6/6); no image has been built.
- Sign-in, any action against a backend, no-script posting, the waiting state, focus after an action, Back, screen readers, other browsers.
- Adaptive verification: `verify.py plan` (standard level) was run; its runner was not.

## Limits

- A second cancelled sign-in that lands while the first cancelled view is rendering stores the same value, so it is cleared with it and not said twice. Telling them apart needs a marker in the session, which is outside this lane.
- A subtotal of 1,000,000.00 or more passed the panel edge at 320 px with 200% text in the earlier mock. Not measured again here.
- Wording for refused and unconfirmed changes is proposed and needs the owner's approval.

## Rollback

Revert the storefront commits of this branch. With the owner edit switch off and no unresolved change, the view returns nothing and the page follows the earlier reads.

## Focus after an action (run 96010e5b, edit-08)

- Cause: the action's redirect remounts the page segment, so the new panel saw no change of view and focused nothing. Reproduced in a networkless container with the real panel, entry panel and styles on Next 16.5.3 / React 19.3.1 and stand-in data and actions: panel element replaced, `focus()` never called, focus on the page body in every hydrated submit.
- Fix: the forms note a submit in module state, which survives the remount and not a document load; the next panel focuses the result once. Same reproduction after the fix: focus on the result on first, repeated and eight keyboard updates; none on an ordinary load.
- Unchanged: without JavaScript, or a submit before hydration, the form posts as a new document and focus is not moved.

## Run a6fe1fa706ee3687 and R1 (edit-12)

- Browser body faults, each shown first on a stand-in: the quantity box was changed to a text box, which its own role locator no longer matched (edit-05, and the two steps after it); `networkidle` was already true of a loaded page, so neither sign-out nor the old tab's answer was awaited (edit-13), and Check again could be read before its page loaded (pending-02). No expected result was relaxed.
- edit-12 was a product fault: the refused second tab was told its change could not be confirmed. Each submit now has its own one-use answer (S lane), and the panel says busy, and only busy, to a refused submit while a change is unresolved, updating or unreadable.
- One earlier expectation changed on purpose: a busy refusal on a failed read said "Your cart has not changed.", which it cannot know. It now shows the busy line.
- Focus reproduction repeated with the `?r=` redirect and a one-use stand-in answer: one render per submit, focus on the answer, nothing said or focused on reload.
- Not run: the full store. No further live run is approved.

