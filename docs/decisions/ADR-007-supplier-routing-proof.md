# ADR-007 · Supplier reservation routing proof

**Status** Proposed for Astra’s review in MQ-203a. Production supplier checkout remains gated.

## Native topology

Medusa 2.23.0’s `completeCartWorkflow` derives compatible reservation locations from the cart sales channel. Its inventory step reserves at the first chosen location and validates sufficient quantity under the native inventory-item lock. The pinned workflow exposes cart validation as a public hook. It exposes no public hook that selects a reservation location or wraps reservation and payment across the entire completion operation. The cart’s line, price, shipping and reservation records remain native.

The validated fixture creates a separate channel, publishable key, stock location association and service-zone shipping option for the existing synthetic pouch. The direct channel and its catalog, region and stock stay intact. The supplier channel links only the supplier stock location. The only routed item is the approved `POUCH-NATURAL` mapping to the native pouch variant. The importer’s default rejects channel-linked locations. In proof mode only, it permits the verified one-to-one synthetic channel and location association. Removing the flag restores the existing rule. There is no new production migration or Store enablement in MQ-203a.

Cart creation with initial lines, subsequent line adds and updates, and native completion validate source and eligibility. A cart cannot switch into or out of the proof channel. Validation reuses the MQ-202 mapping and freshness decision and checks the native location’s unreserved units. A completed cart with its persisted native order link can replay after stock expires. Validation hooks may reject a request. Mutations, pricing, payment and order creation remain in Medusa’s workflows. [Medusa cart availability guidance](https://docs.medusajs.com/resources/commerce-modules/cart/sales-channel-availability) · [Reservation lifecycle](https://docs.medusajs.com/resources/commerce-modules/inventory/reservations-lifecycle)

## Production decision still required

The [late-import probe](../verification/MQ-203A.md#release-blockers) confirms that a supplier import can start after the native completion hook and before the status and reservation commit. The hook cannot protect the rest of the operation. The native inventory lock prevents stock oversell in the proven last-unit case. The import also has an audit publication step outside that native reservation lock. An order can therefore pass using an observation that is no longer eligible for dispatch. Hold supplier checkout until a supported integration serializes supplier import and completion, including direct Store API entry points. A candidate is a scoped coordinator which delegates checkout to the native workflow and shares an outer supplier lock with import and reconciliation. It must prove exclusive dispatch authority, lock ordering and behavior when a checkout response or an importer worker is lost.

## Dispatch and recovery contract

- Start from a confirmed native order linked to its completed cart, with the expected payment state and supplier-location reservations. Use an order event to trigger reconciliation and periodically recover confirmed supplier orders that lack a request. Check final native state even when the event arrives. The pinned completion workflow groups the order event around other workflow steps and authorizes payment later in the workflow.
- Persist the immutable supplier mapping, native order and fulfillment allocation, action, canonical payload digest and attempt metadata in PostgreSQL. Enforce one logical request with a unique constraint. Create or reconcile one native fulfillment under the same allocation before dispatch. Retrying must refer to both existing records.
- Verify effective Redis workflow, event and locking modules and the restart behavior of the chosen deployment. Use a durable claim and fence overlapping workers. On an uncertain result, query the supplier using the original request reference before resubmitting with the same key. Record and bound attempts. Test the gap before dispatch and the gap after acknowledgment but before local persistence.
- Keep pending, supplier acceptance, shipment and terminal failure distinct. Reconcile the reserved native lines with actual fulfillment. Release reservations through the native cancellation and compensation path when eligible. A supplier acceptance or failure carries no shipment status.

The current disposable backend loads the in-memory workflow engine, local event bus and default locking provider. The presence of Redis and a working Store session alone does not establish a durable supplier worker. [Medusa infrastructure guidance](https://docs.medusajs.com/learn/deployment/general)
