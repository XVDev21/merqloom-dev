# C1-S1b · Receipt currency contract

Base `92a12d58b56208f22949b415dbc37f19a6479e7b`. Follow [Entry v1](../handoffs/C1-ENTRY.md) and [ADR-008](../decisions/ADR-008-commercial-pilot.md).

- Carry the native currency from the verified cart and payment collection through completion. Compare the native receipt currency with the expected currency before saving or displaying it. A mismatch after submission preserves the completing fence for reconciliation. Store native currency with every new receipt.
- Currency-less historical receipts may display PHP only when the deployment or order provenance establishes that they came from the accepted demo. Withhold unverified amounts and present a reconciliation state.
- Exercise the existing simulated direct checkout in disposable environments. Prove the USD review and receipt agree with the native order, a lost response replays that order, and the final record counts are one order, one reservation set and one payment. Verify the equivalent PHP regression separately.

The existing shared `OrderTotals` component formats all amounts as PHP. Reserve it before connecting native currency to both checkout and confirmation. Keep the accepted PHP callers compatible.

Scope expansions approved on December 18 cover the shared totals and Cart render, plus the catalog region and price selectors. The USD storefront path requires both the existing disposable simulation gates and the commercial bootstrap profile. Historical PHP fallback requires an operator-verified demo session store and the explicit `MERQLOOM_LEGACY_PHP_RECEIPTS=verified-demo` setting. Unverified receipts show a reconciliation message.

## Disposable results

The accepted base selected PHP independently for catalog and cart, rendered all checkout amounts as PHP, and discarded completed non-PHP receipts. The revised path carries the native currency through pricing, cart, reviewed payment and saved receipt. Changes to reviewed terms require another review. An inconsistent response after submission keeps the original cart fenced.

- Backend typecheck, lint and production build passed. Lint reported five existing fixture warnings. Storefront typecheck and production build passed.
- The disposable USD integration passed against production Next and native Medusa. The catalog and detail showed USD 12.34, the PHP-only variant could not be added, two units totaled USD 24.68 and simulated delivery put the final total at USD 27.18.
- The test proxy dropped the first successful native response and replaced the currency on the second. Both attempts left the session completing with no receipt. A subsequent unaltered replay returned USD 27.18 for the same native order. SQL confirmed one order link, one USD payment at the reviewed total and one reservation for both units. Removing the currency from a synthetic saved receipt showed the reconciliation state and withheld the amount.
- A 390 px Chromium context with JavaScript disabled completed the form journey for one item at USD 14.84. Playwright intercepted browser traffic and forwarded it through Docker exec to the unpublished Store. The browser bridge followed form redirects internally. The separate HTTP integration exercised the original redirects and retry responses.
- Foundation and Compose supply the accepted PHP demo regression. Public checkout uses its existing account redirect outside disposable simulation.

## Reproduction

Use isolated PostgreSQL and Redis with an unpublished network and one migrator. Provision the commercial profile in a database named `mq_c1_s1b_usd` for this fixture. On that confirmed disposable database set `merqloom.c1_receipt_disposable` to `enabled`, and set `MERQLOOM_C1_RECEIPT_DISPOSABLE=yes` on the fixture and runner. Execute `pnpm --dir apps/backend exec medusa exec ./src/scripts/c1-receipt-test.ts` once before starting the private backend. Build the storefront and run `node --test scripts/c1-receipt.test.mjs` inside its unpublished runner with `MERQLOOM_C1_BACKEND=http://mq-c1-s1b-api:9000`, the same disposable database, Redis and shared synthetic completion secret. The test starts Next with the disposable simulation settings. Discard only the verified isolated resources after the run.

## PR #61 review corrections

The account summary now formats each line and subtotal in the validated native currency. An isolated signed synthetic session exercised the actual account route with USD, PHP and unsupported currency responses. Both amounts matched the supplied USD and PHP currencies. The unsupported response displayed the currency message and withheld both amounts. Auth0 provider calls were unnecessary.

The runner binds a fresh loopback port and accepts readiness only after the live child returns a successful response and forwards the unique catalog request through its private proxy. The inert occupied-port sentinel returned zero requests before the ownership check rejected the port. Before the test runs, seed the marker `merqloom:c1-s1b:disposable` with the value `enabled` in the verified Redis container at the private network alias `redis://mq-c1-s1b-redis:6379`. The runner checks the exact Redis target and marker and the PostgreSQL target and marker before allowing cart POSTs.

Final storefront typecheck and production build passed. Both focused tests passed, including the native USD retry and reservation checks.
