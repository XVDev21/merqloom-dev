# C2-P-U · private presentation editor and preview, browser journey · 21 December 2026

Release: C2-P (Astra, 21 December 2026 00:20 UTC). Writer: Claude Sonnet. Base `38918b5baa0a662e4a6dbe88f497e8ec173c3242`. This branch adds the editor and preview components, their unit tests, `scripts/merchant-presentation-browser.js`, this record and the captures beside it.

This is disposable readiness evidence only. It is not a commercial sign-off, publication or pilot acceptance.

## Accepted run

One run of Opus's guarded runner (run 14), recorded in `C2-PRESENTATION-API.md` on the C2-P-S branch (#92):

| Input | Revision |
| --- | --- |
| Harness | `273efd3` |
| App (integration, Astra) | `2c8f57f475b3e018900b0727a78ef94983aab95f` |
| Browser spec and components (#91) | `0021f20cab819af5e6ffde65d4aadfa6f1dbe1f2` |

The merged C2-I browser journey passed 8/8 with presentation off, then all 16 C2-P phases passed with no findings, and the runner reported verified cleanup. Real Next production and Medusa with Admin ran on an internal network behind a counting proxy; Chromium drove one persistent session. I did not rerun it. The commit that adds this record and the captures changes documentation only, so the tested files are byte-identical to `0021f20`.

| Phase | What the browser checked |
| --- | --- |
| off-both-off | Both flags unset: `/onboarding/presentation` and `/onboarding/preview` are empty-body 404s with no cache, referrer or robots leaks |
| off-setup-only, off-presentation-only | Each flag alone keeps both routes closed. The workspace shows no presentation entry |
| editor-empty | Workspace checklist and private preview row. Same-origin referrer policy and no-store on the workspace, name editor and editor. Shop name read-only. Empty fields, "Style: Sage" with no selector, code-point counters, no `maxlength`, labels, Back to setup, Sign out, described fields |
| save-and-preview | Counter follows typing. One POST. Redirect with a single "Presentation saved." that disappears on editing. Reload keeps the draft. Preview shows only saved text, notices, one `h1`, no form or purchase controls |
| save-nojs | Without JavaScript: trimmed save, real `Origin` on every form POST (never null), newlines kept, 121 characters keep typed input with `aria-invalid`, no success beside an error, error stays on the clean editor URL, Save and preview |
| validation | 120 and 600 limits counted in code points (emoji), joiner, zero-width and bidi controls rejected, with messages, described errors and clearing |
| preview-empty | No eligible product: guidance, exact contract notice, no publish instruction or control, no products, no leaks |
| preview-ready | Desk Tray with Natural USD 12.34 and Walnut USD 18.50, availability labels, exact units, buying-off notice, no links or controls, no images before rights are approved |
| preview-caps | 25 eligible products show 24 with counts; Wide Rack shows 4 of 5 options; stable order on reload; every product titled |
| conflict | A second browser saves first. Saved version and typed input both shown, "Save my version" and "Use the saved version". Retry succeeds with confirmation and no leftover conflict. An unchanged re-save that meets a newer draft shows the conflict, never the saved notice |
| proxy-failures | Presentation and preview each with 503, malformed, version 2, extra key and revision failures: private headers, failure state, no leak, Try again, Sign out. Unavailable and waiting fail closed. Retry recovers. A failed preview can be left and Back shows nothing |
| public-parity | The fully eligible product matches the public store finish for finish and USD amount. The mixed product lists only eligible variants. Public cards, cookies, native counts and selected finish unchanged |
| matrix | System, Light and Dark against both schemes at 320, 390, 768, 1280 and 1440: no overflow, text contrast 4.5:1. 200% text at 320, 390, 768 and 1280. Reduced motion. Both pages render without JavaScript |
| expired | After expiry the held editor's save lands on the expired notice with no shop data or typed text in the page, URL or storage. Back shows nothing from the earlier editor. Direct visits show the notice. Signing in again restores the checklist |
| revoked | Native revocation: workspace, editor and preview fail closed with no name, text, products or editor. A waiting applicant sees nothing |

Preparation for each phase is in the C2-P-S record.

## Earlier runs

| Run | App | Spec | Result | Cause and change |
| --- | --- | --- | --- | --- |
| 1 | b767141 | fe3685f | phase 1 failed | Chromium throws on a navigation to an empty-body 404. Disabled routes are read as requests |
| 2–4 | b767141, b26dc0c | c05a689, aedf758 | phase 5 failed | React's hydrated `$ACTION_*` keys were rejected by the save action. Astra ignores them |
| 4–5 | b26dc0c | aedf758, 1b0c114 | phase 5 failed | `/onboarding/preview` was prerendered static because the build has no proof flags. Astra made it `force-dynamic` |
| 6–7 | e130ba0 | 1b0c114 | phase 6 failed | `Referrer-Policy: no-referrer` on storefront documents made a scriptless form post send `Origin: null`, which Next refuses. It also broke the merged C2-I scriptless name save. Astra changed it to `same-origin`; the spec now requires that |
| 9 | cc4c25b | f7630a6 | phase 6 failed | A scriptless error posted to the `?saved=1` URL and could sit beside the saved notice. Clean permalink and a saved prop inside the form |
| 10 | 707b238 | 3e80d26 | phase 8 failed | My no-publish check matched the contract notice "Nothing has been published". Scoped to the guidance |
| — | — | cec164d | review finding | Opus found that the first form fix swallowed a conflict or error returned for an unchanged re-save. Only history from before the submit is ignored now |
| 11 | 707b238 | 7708eb4 | phase 10 failed | Seed handle sorted the five-variant product 25th. Handle renamed |
| 12 | 707b238 | 7708eb4 | phase 13 failed | Spec race in the parity phase. Each link's own target is awaited |
| 13 | 707b238 | 138994f | phase 15 failed | Back after expiry restored the earlier editor from Next's client router cache. Astra revalidates the onboarding layout before access-loss redirects |
| 14 | 2c8f57f | 0021f20 | passed | |

## Captures

In [c2-presentation-browser](c2-presentation-browser/), from run 14. All data is synthetic: a made-up shop name, tagline and products. No account email, password or Admin address appears.

| File | Shows |
| --- | --- |
| editor-390, editor-1280 | Empty editor. The reserved 1440 name is not used: the capture is 1280 wide |
| invalid-1280 | A rejected hidden character with the typed text kept |
| conflict-390 | Saved version beside typed input, with both actions |
| preview-320, preview-390, preview-1440 | Saved details with Desk Tray |
| empty-390 | No eligible product |
| caps-1280 | 24 of 25 products, 4 of 5 options |
| expired-1280 | Expired notice after the held save. The spec labels it `expired-390`, but that browser was 1280 wide |
| revoked-1280 | Fail-closed page after revocation |

## Limitations and open points

- Joiners: ZWJ, ZWNJ and the soft hyphen are rejected, so joined emoji and some scripts cannot be saved. Astra kept this for the disposable proof; the native-title Unicode review is required before production.
- Parity: the API accepts internal U+2028 and U+2029 in product titles but the client decoder rejects them, so such a title turns the whole preview into an unavailable page. Also a format character in one product title does the same. Recorded in the C2-P-S document.
- The preview route group has no brand fonts, so the saved-details preview and its access-lost page render in the system serif and sans, unlike the editor. The access-lost heading at 1280 is very large with loose line height (`revoked-1280`). Both are cosmetic and not failures of any assertion.
- The preview at 1440 keeps a single narrow product column beside empty space. By design for a saved-details sketch, but not a storefront layout.
- Product placeholders are neutral blocks; images wait for approved rights.
- The expiry fix relies on `revalidatePath` evicting the client router cache. The unit test proves the order of calls and run 14 proves Back; other browsers were not run.
- Chromium only. Synthetic identities and catalog states. No live tenant, provider or retained data. Hosted CI does not run this journey.
- Operator-assisted wording, the first-product request text and a support contact are open product decisions in C2-PRODUCT and are not decided here.

## Rollback

Delete the new components, tests, spec, this record and the captures. The page files import the components, so revert Astra's integration first.
