# C4 · Decisions needed before payments and order email

Version 1 · decision list · 24 December 2026 · author Opus (acting lead) · for Xyrel

C4 adds payment, refund and order email to the merchant's store. The [pilot plan](../roadmap/COMMERCIAL_PILOT.md) names HitPay (payments) and Resend (email) for evaluation (O3), and requires a dated decision for every provider or environment (O6).

C4's acceptance needs signed **sandbox** events, and even a sandbox means:
- an account with a real company;
- credentials;
- a reachable webhook address.

So no C4 provider work starts until the items below are answered.

Answer what you can now. "Not yet" is a fine answer. Nothing here is a recommendation to spend money or sign anything.

## Can start now without any of these

**C4-0, local payment state machine.** The order-side states and their tests can be built against a local simulator that signs its own synthetic events. The states are pending, verified, failed, cancelled and refunded, and the tests cover:
- duplicate and late events converging on one outcome;
- an amount or currency mismatch being refused;
- a redirect alone staying pending.

This uses no provider account, network or secret. It's the same kind of work as the existing offline supplier adapter.

**Approved by Xyrel, 24 December 2026:** C4-0 follows C5-Q, under its own contract and a dated START. Every question below stays open.

## Payments (O3, O6)

| ID | Question | Why it matters |
| --- | --- | --- |
| P1 | Who opens the HitPay account (you, or the first merchant), and under which registered business? | The account holder receives the money and carries the obligations. Engineering never creates provider accounts. |
| P2 | Is HitPay confirmed for this merchant? HitPay must confirm eligibility for the business type, USD acceptance and the payment methods you want. | ADR-008 sets USD as the default. We must not assume a method or currency works until HitPay confirms it for this account. |
| P3 | Which payment methods should buyers see in USD? | This sets the checkout options and the test matrix. |
| P4 | Settlement: which currency and bank account receive payouts, and who reconciles them? | Original amounts, fees and settlement are recorded separately; there is no automatic FX. |
| P5 | Refund authority: who may issue a refund, is there an amount limit, and does a refund need a second person? | This decides who can press Refund and what is audited. |
| P6 | Sandbox first: may we use a HitPay sandbox for C4 testing, with test credentials placed by you directly into the approved environment? | Secrets never pass through chat, Git or agents. |
| P7 | Cost cap and expiry for the sandbox period, and what happens at the cap | O6 needs a cap, an expiry and a rollback for every provider decision. |

## Email (O3, O6)

| ID | Question | Why it matters |
| --- | --- | --- |
| M1 | Sender domain, and who owns its DNS? | Sending needs DNS records on a domain you control. |
| M2 | From name, reply-to address, and who reads the replies? | Buyers will reply to order emails. |
| M3 | Which emails in C4: order received, payment confirmed, payment failed, refund issued? Who approves their wording? | These are the templates and their claims review. |
| M4 | Controlled recipients for testing: a list of inboxes you own | Until release, no email goes to anyone else. |
| M5 | Cost cap and expiry for the email account | Required by O6. |

## Environment and policy (O5)

| ID | Question | Why it matters |
| --- | --- | --- |
| H1 | Where do sandbox webhooks arrive? They need a reachable HTTPS address on an isolated staging host, and its domain, host and monthly ceiling are O5 decisions. | A local disposable stack can't receive real provider webhooks. Until H1 is answered, only C4-0 can run. |
| H2 | Has the responsible adviser confirmed Philippine price display, invoicing, receipts and tax treatment for USD sales? | O5 requires this before C4 integration. |
| H3 | Which buyer data may be sent to each provider (email, name, amount, address), and where is that stated to buyers? | This covers privacy and the external data transfer. |

## How answers are recorded

- Opus records each answer, dated, in the decision register and the handoff log.
- The C4 contract is drafted only from recorded answers, and Xyrel approves it before any provider step.
- Credentials are never requested in chat.
