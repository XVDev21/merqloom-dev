# C3-U verification · Platform page and quote request interface

Lane C3-U (Sonnet), branch `feat/c3-platform-ui`, built on the Amendment 1 head `c6669b7`. Contract: [C3-PLATFORM.md](../handoffs/C3-PLATFORM.md) with Amendment 1. Status: **passed the combined acceptance run** (below). Hosted checks and review are recorded in the pull request. Green checks alone do not grant acceptance.

## What this lane changes

| Path | Change |
| --- | --- |
| `apps/storefront/src/app/page.tsx` | The Platform page, rewritten. The illustrative composites, the PHP order study, the sample fulfillment sheet, the scenario cards and the concept photo are removed (D5, B7). |
| `apps/storefront/src/app/platform.module.css` | New. Deep teal and pale citron (D6), light, dark and system. Applies to `/` only. |
| `apps/storefront/src/app/components/platform-menu.tsx` | New phone menu for the Platform page. It replaces `studio-menu.tsx`, which is not touched. |
| `apps/storefront/src/app/components/shop-perspectives.tsx` | Deleted. |
| `apps/storefront/src/app/(merchant)/onboarding/quote/{view.ts,quote-form.tsx,quote-status.tsx,quote.module.css}` | New. The quote request interface and all of its copy. |
| `apps/storefront/src/app/help/chapters.ts` | The links to `/#example-order` and the sample receipt are gone, and the three chapters that described them are reworded. |
| `scripts/merchant-quote-panel.test.mjs`, `scripts/public-copy.test.mjs`, `scripts/platform-browser.js` | Tests and the browser specification. |
| `docs/conversion/CLAIMS_REGISTER.md` | The C3 section only: 150 entries. |

`studio.module.css` and `studio-menu.tsx` have no importer now. They stay untouched and are removed in a later cleanup with its own reservation (Amendment 1). The legacy `scripts/browser-smoke.js` and `scripts/ux002-mobile-review.js` name the removed "Order study", the testimonial radios and `#example-order`. No CI workflow or package script references them. They are **superseded by `platform-browser.js`** and deleted in the same cleanup. Do not run them against this page.

## The interface the integration lane calls (B5)

All visible quote copy lives in `view.ts` or in the components. The pages pass data and actions and write nothing.

- `quote-status.tsx`
  - default `QuoteStatus({ view, notice?, retry?, submit, withdraw, initialFeedback? })` renders the whole body, including the `h1`.
  - `QuoteCard({ view })` for `/onboarding`.
  - `QuoteProblem({ kind: 'expired' | 'unavailable' | 'service' })`.
- `view.ts` exports `quoteTitle`, the types `QuoteView`, `QuoteInput`, `QuoteFeedback`, `QuoteNotice` and `QuoteSummary`, and the helpers.
- `submit: (previous: QuoteFeedback, formData: FormData) => Promise<QuoteFeedback>` (through `useActionState`, which works without JavaScript).
  - It returns feedback for 400, 413 and 429. The feedback carries the typed input, and for 400 the `fields` the server named.
  - It redirects on success, on 409 and on an uncertain outcome (timeout, 503, malformed reply).
- `withdraw: (formData: FormData) => Promise<void>`.
- Submit field names: `requestKey`, `businessName`, `productSummary`, `catalogSize`, `stockSource`, `launchWindow`, `note`, `consent` (`"true"`, absent when unticked; the action sends `consent:false`).
- Withdraw field names: `id`, `revision`.
- Uncertain retry: the page resolves its handle into `retry: QuoteInput` (with the original `requestKey`) and passes `notice="uncertain"`. The component then shows a read-only recap and a "Send the same request again" button. It posts the same names through `submit`.
- Notices: `conflict`, `withdraw-conflict` (a banner above the status), `uncertain` (needs `retry`), `expired` and `unavailable` (the problem panel instead of the body).
- Unknown field names in a 400 (`requestKey`, `form`) show "Check the form and try again." with no link. Unknown close reasons show "This request is closed."
- The page needs `APP/offer.ts` from the integration lane with `platformOffer()` and `quoteActionEnabled()`, which read the proof flag per request. Until it lands, local checks use an uncommitted stand-in with the same names.

## Phases for `platform-browser.js`

`globalThis.C3 = { phase, base, control }`. Profiles: `off`, `on`, `storefront-only`.

| Phase | Profile | Covers |
| --- | --- | --- |
| `platform-off` | off | The public page with the proof off. Content, removed content, one primary action, the live destination check, the menu, keyboard, the render matrix. Signed in, the action resumes setup and `/onboarding/quote` is 404. |
| `platform-on` | on | The quote action, the account line, the synthetic offer labelled "Example terms for testing only", destinations, matrix. Signed in, the action opens the form. |
| `quote-journey` | on | The onboarding card, the form, headers and title, server field errors with a summary that takes focus and preserved input, a pending button that keeps its size, the open, contacted and closed states, a withdraw behind a native confirmation, a no-JavaScript submit and withdraw. |
| `quote-outcomes` | on | Quoted, declined and no-response in plain words, the onboarding card, and a new request after each. |
| `quote-limit` | on | Three requests, then no form and the time in Asia/Manila. A moved window brings the form back. |
| `quote-uncertain` | on | A lost reply whose request landed (the status shows it and no retry record is left), a 503 before the server and a retry that makes exactly one request, a lost withdraw, the view down, the attempt key lifetime at most 300 seconds. |
| `quote-conflict` | on | Two tabs, and a stale withdraw after the operator moved the request. |
| `quote-expiry` | on | An expired session, then sign-out and Back. |
| `quote-service` | storefront-only | The service problem panel with no stale data. |
| `quote-revoked` | on | Last. A revoked applicant sees "Shop access is unavailable." |

Every sweep covers 320, 390, 768, 1280 and 1440 px in light, dark and system themes: no horizontal overflow, text contrast (4.5:1, or 3:1 for large text), targets of at least 44 px, then reduced motion with no running animation, 200% text at 320 and 390, and keyboard focus rings.

## Checks run

| Check | Result |
| --- | --- |
| `node --test scripts/merchant-quote-panel.test.mjs` in the pinned Node 22 image, `--network none` | Red baselines first. The quote interface had 0 of 20 passing before the files existed. The Platform page had 11 failing, the help links 1 and the claims register 1. Now **36 of 36 pass** (two cases added during the runner iterations: the retry banner with the limit reached, and the card with a closed request at the limit). |
| `tsc --noEmit` and `eslint src/app` on a throwaway copy with a stand-in `offer.ts` | Exit 0 and 0 errors. One existing warning in `components/appearance.tsx`, not changed here. |
| Static render of the page and every quote state, in real Chrome, served locally | No horizontal overflow at 320, 390, 768, 1280 and 1440 px in light and dark. None at 200% text at 320, 390 and 768. No running animation under reduced motion. Every focus stop on the form shows a 3 px ring. |
| Screenshots read | `/` at 1440 light, 390 light and 390 dark (signed out and with the proof on), and the quote form with errors at 390. |
| `node --check` on `platform-browser.js` and `public-copy.test.mjs` | Both parse. |

Contrast, computed from the shipped tokens (WCAG ratios):

| Pair | Light | Dark |
| --- | --- | --- |
| Ink on canvas | 15.72 | 16.02 |
| Muted text on canvas | 7.43 | 10.34 |
| Muted text on surface | 6.76 | 9.08 |
| Text on the teal panel | 9.08 | 8.20 |
| Soft text on the teal panel | 7.33 | 6.62 |
| Ink on citron | 13.46 | 13.46 |
| Citron button on the teal panel | 7.93 | 7.16 |
| Edge on canvas (needs 3) | 4.15 | 5.71 |
| Link colour on canvas | 9.26 | 14.73 |

## Combined acceptance run

Run by Opus (integration lead) in the guarded disposable runtime. I did not run it and I report it as handed to me.

| Item | Value |
| --- | --- |
| Command | `node scripts/c3-runner.mjs --combined` |
| Combined HEAD | `cbb0be6b923e69d72c10c6d6bed8f91d619519aa` |
| Inputs | API `3e3df96`, this lane `72d61f0` (code; later commits on this branch change this record only), integration `ff5ad21`, all on `c6669b7` |
| Result | **Exit 0** |
| Stages | prepare (read tests 8/8, panel tests 36/36, lints and typechecks with 0 errors, both builds), every C3-S producer stage, a reset, `public-copy.test.mjs`, the 10 `platform-browser.js` phases in order, the leak check (86 markers, none in any log), verified cleanup. The API stages include the operator assertion added after my review of #115 (`no-response` only from contacted), whose red baseline at `12a8b27` failed on that assertion alone. |
| No JavaScript | `quote-journey` passed with a missing no-JavaScript context counted as a finding, so the no-JS submit and withdraw ran |
| Phases | `platform-off`, `platform-on`, `quote-journey`, `quote-outcomes`, `quote-limit`, `quote-uncertain`, `quote-conflict`, `quote-expiry`, `quote-service`, `quote-revoked` |
| Captures | `~/merqloom-dev/.git/merqloom-handoffs/c3-captures-b8ea49dd8ce7b02e` (one folder per phase) |
| Test data | Synthetic applicants and requests in the disposable stack only. No real account, email, provider, tenant or transaction. |

An earlier acceptance run at combined `f8708b2` (API `328d5c1`, this lane `7f3114d`) also exited 0. This run supersedes it: it adds the operator guard and the no-JavaScript proof.

Before these runs the phases were iterated one by one (runs 1 to 12). Those were iteration only. What they changed, all in this lane:

- The spec waits for transitions to finish before measuring, and caps every wait. A frozen colour fade inside a closed `<details>` had read as a contrast failure.
- The wordmark on `/` is sized to the viewport, because the shared nowrap wordmark ended at 384 px in a 320 px viewport at 200% text.
- The spec found the onboarding card by its own region, filled empty selects correctly, set `noValidate` on the quote form, waited for client-side redirects, and checked the closed quote route without navigating.
- `QuoteCard` shows the limit when the last request is closed and another is not allowed.
- The unused `service` feedback branch and its copy were removed.
- A lost reply that already committed shows the status, not the retry screen. The retry screen is exercised with a 503 before the server.

Not covered by this record: the hosted CI checks (Foundation and Compose) at the final head, and any real-device or real-assistive-technology test.

## Not run, and why

- **`platform-browser.js` and `public-copy.test.mjs` by me.** Opus ran them in the combined run above. I never ran them directly.
- **The real React submit outside the runner.** The panel tests render static markup. The `useActionState` round trip, the pending state and focus on the error summary are proven by the `quote-journey` phase of the combined run.
- **The integration pages.** `quote/page.tsx`, `onboarding/page.tsx`, `actions.ts` and `offer.ts` belong to the integration lane. The panel tests stub them.
- **No JavaScript.** The `quote-journey` phase opens a second context with scripting off. If the runner cannot expose the browser, the phase records a finding and fails, so a pass proves the no-JavaScript submit and withdraw ran. Proven in the acceptance run at `cbb0be6` (earlier runs only logged a skip, which run-code output does not show).
- **A real Auth0 or Google tenant, email, and any real offer.** None is used or needed.
- **Contrast of states I could not render statically.** The pending and disabled states are covered by the matrix in the browser phases.

## Rollback

Revert this interface PR after the integration PR (Amendment 1 order: integration, interface, producer). The public page change under D5 reverts with it. No data, dependency or configuration changes are made here.
