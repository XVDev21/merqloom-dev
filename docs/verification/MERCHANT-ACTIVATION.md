# Merchant activation verification

The implementation started at `5522f66fd93c863ad6a136e7ec6bc587d78fca3c` after Astra transferred the single shared checkout. [Handoff](../handoffs/SOL_MERCHANT_ACTIVATION.md) · [Operator and persistence contract](../architecture/MERCHANT_ACTIVATION.md)

## Production exercise

Medusa 2.23.0 and Next.js 16.3.8 ran production builds on a fresh labeled Docker Desktop test network. PostgreSQL used a new test volume, Redis used its own container and every test port was private to the app container. Before any HTTP setup, the fixture verified the selected database marker and matched the API's publishable key and region to that database. The retained Store was checked read-only and its services stayed healthy.

| Check | Observed result |
| --- | --- |
| Assignment and isolation | Registration stayed in waiting until an operator supplied three verified IDs. Overlapping repeats converged. A competing applicant could neither claim the deployment nor read or change the draft. Native Admin credentials and applicant credentials failed on each other's routes. |
| Draft and recovery | Server rejected a whitespace-only value and preserved the input. After Medusa stopped during a save the form retained the name and offered retry. A held database row delayed the retry. The pending control was disabled and its width changed by less than 1 CSS px. |
| Draft persistence | Workspace displayed the saved name. After sign-out, a production backend restart and fresh sign-in, it displayed the original name and previous edits were available. The underlying Medusa Store name was unchanged. |
| Concurrent writes and revocation | Two different names based on the same revision produced one save and one conflict. An identical replay returned the existing revision. A database lock queued a real save behind operator revocation. The queued save returned 403 and the previously signed-in browser lost draft and product-link access on the next request. |
| Native Admin handoff | The initial browser landed on native sign-in, which had zero login controls because provider discovery returned 404. On the fixed production build, the native provider list returned only `emailpass`, POST and unknown-actor discovery returned 404, and the separate invited native account signed in and reached the real Desk Tray in Products. |
| Rendering and accessibility | Desktop and phone captures were reviewed. The path worked at 320 and 390 CSS px and at 200% zoom, used visible keyboard focus, switched Light, Dark and System, and respected reduced motion. The no-JavaScript path supported foreign registration, owner sign-in, validation, save and expired-session recovery. |

## Rendered evidence

| State | Desktop | Phone |
| --- | --- | --- |
| Waiting | [1440](screens/merchant-activation/waiting-1440.png) | [390](screens/merchant-activation/waiting-390.png) |
| Assigned setup | [1440](screens/merchant-activation/setup-1440.png) | [390](screens/merchant-activation/setup-390.png) |
| Workspace | [1440](screens/merchant-activation/workspace-1440.png) | [390](screens/merchant-activation/workspace-390.png) · [Dark](screens/merchant-activation/workspace-dark-390.png) |
| Independent native sign-in outcome | [Products](screens/merchant-activation/native-products-1440.png) · [Desk tray detail](screens/merchant-activation/native-product-detail-1440.png) | |
| Recovery | | [Validation](screens/merchant-activation/validation-390.png) · [Unavailable during save](screens/merchant-activation/save-unavailable-390.png) · [Pending](screens/merchant-activation/saving-390.png) · [Expired](screens/merchant-activation/expired-390.png) · [Revoked](screens/merchant-activation/revoked-390.png) |

## Engineering checks

- Adaptive verification scoped the test gate. `pnpm lint`, `pnpm typecheck` and `pnpm build` passed locally. Backend lint, typecheck and the production build ran again after the Admin discovery fix. Existing warnings came from previously accepted scripts and the shared Appearance control.
- The activation integration check failed on the original missing route and passed on the implementation. The provider-discovery test failed on the original 404 and passed after the exact read-only path was restored.
- The production merchant integration suite passed 4 of 4 after the final backend build. A separate read-only check confirmed the retained database had no activation table and its Store returned HTTP 200.
- An initial concurrency probe used a snapshot that masked queued Postgres sessions. Refreshing the statistics snapshot let the test observe the revoke and save waiters before releasing the row, without changing the runtime concurrency behavior.
- Playwright CLI exercised the production journeys and captured the appearance and commerce handoff. GitHub Actions provides the full Foundation and Compose gates on the PR's review head.

## Astra visual review

The initial renders inherited the legacy indigo palette and showed the native Store name without a label. The Console now shares the scoped sage palette from the accepted Store. The workspace labels the Assigned store separately from the saved shop name. Refreshed Console captures above use the corrected palette. The next production Storefront build passed lint and type checking. Playwright rechecked waiting, invalid and failed saves, pending and saved workspace, expired and revoked states, the Store catalog, product detail and Walnut selection.

The primary workspace action measured 9.63:1 at rest and 7.32:1 on hover in Light. Dark measured 10.26:1 at rest and 8.56:1 on hover. Focus remained visible in both themes, and the System selection followed the browser color scheme.

## Boundaries

The workspace saves a private activation draft. Shop publication, ownership transfer, live commerce, buyer and supplier scope changes, and retained rollout require separate releases. Revoking setup access does not revoke an independently issued native Admin account. The hosted Storefront needs a configured browser-facing HTTPS Admin origin before offering its product link.
