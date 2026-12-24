# C4-0-S payment proof: provider, ledger and owner routes (proof only)

Contract: `docs/handoffs/C4-0-PAYMENT-STATES.md`, Amendment 1 (A1 to A12). This file records the wire formats that C4-0-T (the runner and the sequence suite) relies on, what was proved, and what was not run.

## Gate

The simulator provider and its ledger module load only when `MERQLOOM_C4_PAYMENT_PROOF=yes` and `DATABASE_URL` ends in `/mq_c4`. `medusa-config.ts` refuses to start with the flag on any other database. The ledger migration `Migration20261224200000` runs only on `mq_c4` carrying the database-level setting `merqloom.c4_payment=enabled` (setrole 0), and has no `down`.

**Without the marker** (flag on, marker absent) the provider is registered, which cannot be avoided at config time, and Medusa's webhook route answers `200`. Behind it everything is inert (A12): `getWebhookActionAndData` returns `not_supported` and writes nothing, `authorizePayment` and `getPaymentStatus` answer pending authorization, native rows are unchanged, and the owner routes are an empty private `404` before authentication. One shared check serves the provider and the routes: the marker read with setrole 0, a positive answer cached for the life of the process, a negative answer or a failed query asked again.

## Files the runner provides

| Variable | Content |
| --- | --- |
| `MERQLOOM_C4_PAYMENT_PROOF` | `yes` |
| `MERQLOOM_C4_SIM_KEY_FILE` | 64 lower-case hex characters (32 bytes). With the proof on, the **provider constructor** fails startup if the file is missing, empty or not 64 hex characters, so every Medusa boot with the flag needs it, including `medusa db:migrate` and `medusa user --invite`. |
| `MERQLOOM_C4_OWNER_FILE` | Supplier-binding shape with `sources: []` and `permissions: ['read']`. Read on every request. |

## Webhook

`POST /hooks/payment/mq-sim_mq-sim` (Medusa adds the `pp_` prefix; `pp_mq-sim_mq-sim` also works). The route always answers `200` for an enabled provider, and processing happens later on the event bus after a delay of **5000 ms** (`webhook_delay` set in the payment module options is not seen in 2.23). The local event bus does not retry a throwing subscriber. Poll with a deadline longer than 5 s.

- Header `merqloom-sim-signature: t=<unix seconds>,v1=<hex>`, parsed case-insensitively by name. The signature is HMAC-SHA256 over `<t>.<rawBody>` with the key bytes.
- Body: exactly `{id, type, sessionId, amount, currency, occurredAt}`. `type` is `payment.authorized`, `payment.captured` or `payment.failed`. `amount` is a decimal string in major units; the amount handed to Medusa is always the session's own. Any other field is a parse failure.
- Helper: `scripts/payment-proof-sim.mjs` (`signEvent`, `eventBody`).

A body that is not JSON is refused by Medusa's own body parser with `400` before the provider runs; nothing is stored for it. A valid JSON body with a wrong shape (for example an extra field) reaches the provider and is a `BAD_SIGNATURE` refusal.

Checks, in order: header and body parse and signature (pre-signature failures store only a code and a time in `payment_proof_refusal`: `BAD_SIGNATURE`, `STALE_SIGNATURE`, and `IDEMPOTENCY_CONFLICT` for a repeat id with other bytes); timestamp within 300 s of database time, either direction; then the event id is claimed in `payment_proof_event` and these checks are recorded on that row: `UNKNOWN_SESSION`, `AMOUNT_MISMATCH`, `CURRENCY_MISMATCH` (case-insensitive), `INVALID_TRANSITION` (authorized or captured after a cancelled order, collection or payment).

Replays of an id: the row's `deliveries` and `last_received_at` are updated; a different digest is a conflict; a first refusal stays refused; an accepted event whose effect is already native runs nothing; an accepted event whose effect is not native runs again only after 30 s without a delivery. Everything else returns `not_supported`.

`authorizePayment` and `getPaymentStatus` answer from the strongest accepted event for the session (`captured`, then `authorized`), and otherwise pending authorization. A client completing a cart never authorizes. Which non-authorized status Medusa 2.23 handles cleanly (A2 "prove") is **pending authorization**: `authorizePaymentSession` returns null for it, and `pending` makes it throw `NOT_ALLOWED`.

## Owner routes

`GET /admin/payment-proof/orders/:id` and `GET /admin/payment-proof/sessions/:id` answer `{state, partiallyRefunded, events:[{id, type, decision, code, deliveries, firstReceivedAt, lastReceivedAt}]}`. Private and no-store. The owner is the user in `MERQLOOM_C4_OWNER_FILE`; anyone else gets `403 {error:{code:'PAYMENT_PROOF_FORBIDDEN'}}`, an unauthenticated caller `401`, an unknown order or session `404 {error:{code:'NOT_FOUND'}}`.

State, computed on every read (A5): `cancelled` (order, collection or payment cancelled, nothing captured), `refunded` (succeeded, non-deleted refunds reach the captured amount), `verified` (a native payment exists; `partiallyRefunded:true` when succeeded refunds are above 0 and below captured), `failed` (an accepted `payment.failed` and no accepted authorized or captured event, nothing native), otherwise `pending`.

## Where refunds are tested

Medusa's native refund (`POST /admin/payments/:id/refund`) needs the payment collection linked to an order, and the `api` stage deliberately completes no orders, so refunds are not exercised here. The refund cases (partial and full, counting only succeeded refunds) belong to the sequence suite, which completes carts into orders. The refund state rules (`derivePaymentState`: refunded, partially refunded, pending and failed refunds count as nothing) are covered by the unit stage.

## Operational limits

- **No SQL here binds an array.** Medusa's module manager (MikroORM) inlines `?` values into the SQL, so `= any(?)` with an array becomes an invalid list there while the application's knex connection accepts it. Found by the first runner pass: events for real sessions never reached the ledger. Every list is spelled `in (?, ?, ...)` with scalar values, and a unit test asserts it.
- **A natively cancelled payment makes the session count as cancelled.** Medusa cancels a payment itself when authorization fails after the payment row exists, so later authorized or captured events for that session are refused with `INVALID_TRANSITION`. This fails closed.
- **A post-signature refusal claims the event id for good.** For example, `UNKNOWN_SESSION` sent before the session exists keeps that id refused on every redelivery. A sender must use a new event id once the session exists.
- **Any Medusa boot against `mq_c4` without the flag disables the provider row** (`payment_provider.is_enabled = false`), as does any run that does not register it. `createOperator` (`medusa user --invite`) and any `medusa exec` must carry the flag and the key file.
- After a gate-on run the `payment_provider` row for `mq-sim` stays in `mq_c4`, disabled once the provider is no longer registered.
- `payment_proof_refusal` is an unauthenticated write path, acceptable for a disposable proof. C4 integration must bound it.
- The event bus holds the raw body and signature in memory until processing.
- Partial captures, provider retries, settlement and disputes are not modelled.

## Verification status

Run offline in the pinned image (`--network none`): the unit stage (18 tests), `pnpm --dir apps/backend typecheck`, `pnpm --dir apps/backend lint` (0 errors, 5 warnings, none in these files) and `pnpm --dir apps/backend build`. **Not run by the author:** the `api`, `api-concurrency` and `unmarked` stages, the migration, and any browser. They need the guarded runner, and nothing in this file is evidence of them. SQL against `payment`, `capture`, `refund`, `order_cart`, `cart_payment_collection` and `payment_session` assumes Medusa 2.23's column names (`payment_session_id`, `status` on refunds, `canceled_at`), which the first runner pass will confirm.
