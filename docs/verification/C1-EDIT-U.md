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
| `f4-account` | **Fails: 6 of 12** (12/12 at base `e8d1706`). Its stand-ins lack the panel import, `ownerCartEditView` and `ownedCartState`. The file is outside this lane's reservation; a stand-in-only change passes 12/12 on a scratch copy and waits for an Astra addendum. |
| `dx-2b-access`, `c1-buyer-ownership`, `mq401-1-fixes` | 9/9, 1/1, 35/35 on `9be31d3` |

Render check, static and not the running app: the real `page.tsx`, panel and stylesheets with synthetic views, plus the base page at `e8d1706` for comparison. 399 renders at 320, 390, 768, 1280 and 1440 px in light, dark and system-dark, and at 200% text. No horizontal overflow, text under contrast (lowest 6.76:1), target under 44 px, console error or outside request. Four split amounts, all on the base page at 320 px with 200% text; none on the new views. Rendered on `6ec7cb0`, after the server merge; the page and panel are unchanged since.

## Not run

- `next build` (the shared heavy slot belongs to the Q lane; CI builds this head).
- `scripts/c1-edit-browser.js`: written to the Q lane's planned runner contract, parsed only. The runner and its fixtures are not on this branch.
- Sign-in, any action against a backend, no-script posting, the waiting state, focus after an action, Back, screen readers, other browsers.
- Adaptive verification: `verify.py plan` (standard level) was run; its runner was not.

## Limits

- A subtotal of 1,000,000.00 or more passed the panel edge at 320 px with 200% text in the earlier mock. Not measured again here.
- Wording for refused and unconfirmed changes is proposed and needs the owner's approval.

## Rollback

Revert the storefront commits of this branch. With the owner edit switch off and no unresolved change, the view returns nothing and the page follows the earlier reads.
