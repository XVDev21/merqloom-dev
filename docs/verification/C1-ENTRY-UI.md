# C1-U · Buyer entry panel

Base `3d30850`. Follows [entry contract v1 and v1.1](../handoffs/C1-ENTRY.md) and the [state allowlist](../handoffs/c1-entry.json).

## What it does

`account/entry-panel.tsx` renders the buyer account view from a typed server-side `{version, audience, state, action}`. The action for each state comes from the panel's copy of the allowlist. A pair outside it renders the neutral `denied` view without the caller's content. Query parameters and client state select no state or destination.

The account page produces three views today:

| Configuration | State | Notes |
| --- | --- | --- |
| Account sign-in not configured | `unavailable` | Adds a "Try again" read that disables itself while pending. Disabled sign-in buttons stay. |
| Configured, signed out | `signed-out` | `?error=auth`, set by the existing sign-in callback, still adds its notice. It changes no state or destination. |
| Signed in | `ready` | Existing cart summary, edit and sign-out controls. |

`denied`, `expired`, `cancelled`, `retry` and `conflict` have no producer. No route, action, query flag or switch reaches them. A failed or cancelled sign-in still returns the signed-out view with the existing notice, and an expired sign-in shows the signed-out view.

## Handover to C1-S2c

- Build the view with `entryView(state)` from server-held state. Pass no children for `conflict`.
- The conflict view omits the "Back to cart" link so that it offers exactly two actions.
- The producer signal is described in [C1-TRANSFER](C1-TRANSFER.md). Signing out must disconnect the guest cart, as decided on 19 December. The panel's copy does not yet warn the buyer about that.

## Checks on 19 December 2026

Disposable Compose project with its own ports, volumes and generated secrets. Auth0 values and the signed-in session cookie were synthetic; no provider was contacted.

- Storefront `tsc --noEmit`, `eslint .` (0 errors, 1 existing warning) and `next build` passed.
- A server-render check outside the repository: all 8 buyer states match `c1-entry.json`; the conflict view has two links in order, no form or button, and no account cart data; six invalid views render the neutral view. Removing the action comparison made it fail.
- `scripts/c1-entry-browser.js` against the production build passed for `unavailable`, `signed-out` and `ready`: private no-store, five widths in light and dark, contrast, keyboard order and focus, forged queries, no JavaScript, no console errors. The development server replaces the cache header, so run it against a production build.
- The catalog, cart and checkout, and no-JavaScript regressions passed on the development stack with their port rewritten.

## Limits

The conflict, denied, expired, cancelled and retry views were checked by server rendering only, not in a browser: their layout, contrast and focus are unverified. Screen readers were not tested. The retry button's pending state was not observed.
