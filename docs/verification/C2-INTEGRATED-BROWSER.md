# C2-I-T · integrated merchant setup, browser journey · 20 December 2026

Release: C2-I (Astra, 20 December 2026 13:19 UTC). Writer: Claude Sonnet. Base `b5ddec3c75232146ff8fc688b7c6035476da7c24`. This branch adds only `scripts/merchant-setup-integrated-browser.js`, this record and the captures beside it. There is no application change.

This is disposable readiness evidence only. It is not a commercial sign-off, publication or pilot acceptance.

## Accepted run

One run of Opus's guarded runner (run 6), recorded in `C2-INTEGRATED-API.md` on the C2-I-S branch (#88):

| Input | Revision |
| --- | --- |
| Harness | `564797a` |
| App (#87) | `04a9fd65c0586b733349b459835bc9a1e360aa87` |
| Browser spec | `12feaa87faf33a851f17528409d65127ecde6556` |

All eight phases passed with no findings, the HTTP suite passed, and the runner reported verified cleanup. Real Next production and Medusa with Admin ran on an internal network; Chromium drove `/onboarding` in one persistent session. I did not rerun it.

| Phase | What the browser checked |
| --- | --- |
| register | Account creation through `/start`; waiting page without shop data |
| onboard | Unnamed checklist before the name form. First name and a stale second save without JavaScript. Reload. Two-browser edit conflict with input kept and retry. System, Light and Dark against both system schemes at 320, 390, 768, 1280 and 1440, text contrast 4.5:1. Reduced motion. 200% text at 320, 390, 768 and 1280 including header, rail and the open Appearance menu. Keyboard order with visible focus. No-JavaScript disclosure and refresh. Separate Admin sign-in, then Products and Inventory. Sign-out, Back, and sign-in again |
| setup-down | Real backend 503: retry page without checklist. `?edit=1` still edits the name, including a stale no-JavaScript save |
| recovered | Checklist returns |
| setup-malformed | Version 2 body: same fail-closed checks as setup-down |
| expired | Expired page without shop data; sign-in restores the checklist |
| off | Proof flag unset: the existing workspace, no checklist |
| revoked | Native revocation: unavailable page, no name, counts, Admin link or name form |

How each phase is prepared is in the C2-I-S record.

## Earlier runs

| Run | Result | Cause and change |
| --- | --- | --- |
| 1 | failed | A harness bug, described in the C2-I-S record |
| 2 | onboard failed | The spec's label lookup also matched the next-step region. Exact lookups |
| 3 | onboard failed | 200% text at 320: side rail Sign out overflowed |
| 4 | passed, with the rail reported as a known defect | Astra then fixed the rail; the spec made it a failure again |
| 5 | onboard failed | 200% text at 320: header wordmark overflowed. Astra fixed it and narrowed small-screen padding |
| 6 | passed | |

## Captures

In [c2-integrated-browser](c2-integrated-browser/), from run 6. All data is synthetic. The applicant email is covered in `waiting.png` and `revoked.png`.

## Limitations and open points

- When only the setup read fails, the retry page has no side rail, so it offers neither Sign out nor a route to the name editor. The same page already appeared for activation failures; a setup failure now reaches it too. This matters on a shared device and is Astra's decision. The journey does not assert either control there.
- At 200% text on a 320 wide screen a long shop name breaks inside a word. Nothing overflows.
- The small-screen padding change also applies at normal text size and with the proof off.
- Chromium only. "Appearance" was exercised through the stored control and the emulated system scheme.
- Synthetic identities and catalog states. No live tenant, provider or retained data. Hosted CI does not run this journey.

## Rollback

Delete these files. Nothing imports them.
