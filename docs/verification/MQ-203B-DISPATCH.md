# MQ-203b · Durable mock dispatch proof

The proof starts at accepted main `e0149c133b84d5ee14ea728d43a219738d5705a8` ([PR #35](https://github.com/XVDev21/merqloom-dev/pull/35)). Its scope follows the [dispatch contract](../decisions/ADR-007-supplier-routing-proof.md#dispatch-and-recovery-contract). It covers the single synthetic North supplier and the mapped Pouch variant in the existing unpublished proof topology. The retained Store keeps supplier purchasing disabled.

## Dispatch boundary

- Order discovery starts with Medusa’s completed cart and linked order. Checkout ownership, payment, totals and currency, mapping, stock freshness, shipping option and source reservation must all agree. Supplier import, reconciliation, checkout and native allocation share the PostgreSQL supplier gate.
- A unique request records the immutable allocation and its versioned payload digest before the native workflow starts. Medusa creates the fulfillment and consumes the reservation at the verified supplier location. The worker checks the native link, inventory change, item and quantity, and absence of shipment or labels before recording the fulfillment ID. The fulfillment assignment and ownership release commit together.
- Each worker claims a due request with a 45-second lease and an opaque token. The send and finalize transactions verify the current lease token and native state before writing. A three-attempt limit applies to actual simulated sends. Transient failures have increasing backoff. Known supplier rejection terminates the request.
- The offline adapter produces a stable synthetic receipt. Its acknowledgement commits in the attempt journal before the separate request acceptance commit. A later worker reads and validates that acknowledgement by request key and payload digest before considering another send. The adapter makes no network call. Accepted and failed are supplier request states. Medusa retains authority over fulfillment and shipment.
- The proof-only `order.placed` subscriber and periodic reconciliation use the same worker. A premature or missed event can be reconsidered by the bounded scan. The hosted runner deliberately leaves the subscriber off on the checkout server, then invokes the scan and duplicate subscriber deliveries from separate processes.

## Reproduction and limits

Use the [verified disposable setup](MQ-203A.md#reproduction) with `MERQLOOM_SUPPLIER_DISPATCH_PROOF=true` on the test process in addition to the routing flags. Run `MQ203A_INTERRUPTION_PROBE=yes pnpm test:supplier-routing`. Only the guarded fixture creates the request and attempt tables. The Foundation workflow confirms those tables are absent in its ordinary database. The retained stack is outside the write test target.

The red run created an eligible supplier order and failed because the proof had no durable dispatch journal. [Baseline Foundation run](https://github.com/XVDev21/merqloom-dev/actions/runs/46650718975)

The restart checks stop only their controlled worker process. One checkpoint precedes the offline send, with a committed lease and fulfillment. The other follows committed acknowledgement and precedes local acceptance. After the worker stops, the fixture makes the old lease due without waiting for the timer. It verifies stable request and fulfillment IDs, one accepted receipt, retry exhaustion, no labels, and no shipment. The PR records the exact-head checks and any iteration.

An interruption inside native fulfillment creation can leave a durable intent with an unresolved native result. This proof keeps that intent fenced for inspection. The simulated supplier receipt shares the same database and commits independently from local acceptance. Cross-system failure, async Medusa recovery, missing native links, the scheduled tick in a pilot deployment, and concurrent merchant mutations outside this proof need separate evidence before activation. Production supplier checkout and dispatch remain gated.
