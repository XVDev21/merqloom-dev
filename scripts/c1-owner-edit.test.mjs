// C1-EDIT-1 Q: red baseline for the proof-only owner quantity edit. Expectations follow the START and Q's matrix
// (A1–A18, corrected A16). They do not guess S's signatures: until S's interface is on the base, every test fails
// with the same reason, the module is absent. Nothing here is skipped or weakened.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const owner = new URL('../apps/backend/src/modules/buyer-ownership/owner-edit.ts', import.meta.url)
const missing = () => {
  if (!existsSync(fileURLToPath(owner))) throw new Error('S interface not on base: apps/backend/src/modules/buyer-ownership/owner-edit.ts is absent')
}

const cases = [
  ['A1 positive control: eligible savedCartIn with a matching grant, one exact absolute quantity commits once'],
  ['A2 protected control: C1-owned cart without intent is refused and never written'],
  ['A3 native update refused, including quantity zero, on an eligible cart'],
  ['A4 ordinary guest, supplier and default install are unchanged'],
  ['A5 stale replay after commit is refused, the committed value is kept, no automatic resubmission'],
  ['A5b (S §7, O1) a known lease id on /internal/buyer/cart/edit answers its resolved state and never re-executes'],
  ['A6 lost response after commit is unknown, not failed, and a reread shows the committed value'],
  ['A6b (S §7) a storefront-generated lease id resolves through /cart/outcome; a missing id is tombstoned cancelled, so a late insert of it fails'],
  ['F1 (S §1) edit flag off: no lease, no edit route, view null; found answer byte-identical to today'],
  ['F2 (S §7, v1.1 d) edit flag on: found answer adds totals, revision and lines [{id, quantity, title, variantTitle, sku}] from the backend; keys pinned for the flag-on shape'],
  ['M1 (S lifecycle, replaces v1.1 a) the gated module apps/backend/src/modules/buyer-owner-edit registers only when MERQLOOM_C1_BINDING_PROOF=yes and MERQLOOM_C1_OWNER_EDIT_PROOF=yes; the migration keeps the disposable gate (DB name plus merqloom.c1_buyer_binding=enabled); no c1_owner_edit marker exists'],
  ['G1 (S v1.1 b) under the transfer proof with the schema present, GET /store/carts/:id answers 409 CART_TOTALS_UNCONFIRMED for a cart with pending totals or an unresolved lease, whatever the flags say'],
  ['G2 (S v1.1 b) with that 409, legacy savedCartView fails closed as unavailable and adopted ownedCart as refused or denied; no amounts reach either'],
  ['N2 (S v1.1) fence refusals use the fixed messages merqloom owner edit refused: reserved|grant|stale|protected|expired with SQLSTATE P0001; the DB quantity fence covers only carts with a buyer_cart_totals row'],
  ['N1 (S §7) native refusals: P refusal is 409 CART_EDIT_REFUSED; reserved merqloom_owner_edit is 400 RESERVED_FIELD on three routes'],
  ['A7 failed resolver is unknown absent definitive evidence and implies no success'],
  ['A8 a refresh for an old revision never clears newer pending work'],
  ['A9 pending status persists across reload and devices, cleared only by a verified refresh for the current revision'],
  ['A10 sign-out or revoke during an edit gives access lost (v1.1 c: no outcome in that state), with no edit controls and guaranteed cleanup'],
  ['A11 after an edit, line totals and subtotal match the new quantity; no old totals while unverified'],
  ['A12 proof off: no grant and no change to native behaviour'],
  ['A13 a synthetic log canary appears in no log layer'],
  ['A14 (O5, O6) a writer held past expires_at is unknown on every device; a commit is refused and rolls back; the next tick gives no-write'],
  ['A15 (O7) a held writer that rolls back is no-write once the tick sees cancelled_at committed'],
  ['A16 (corrected per Astra) no wall-clock bound from TTL or session end; unknown while held; time to first eligible pass measured after release'],
  ['A17 (O8) a writer committed before expires_at is written in the shared DB state'],
  ['A18 (O10) a GET writes nothing and never resolves a lease'],
  // Astra's Interface v1 disposition: cancellation, replay scope, switch-off pending totals.
  ['C1 missing-id cancellation first, then a delayed edit with that id: the edit does not apply and nothing replays'],
  ['C2 a conflicting insert on the same unique key re-resolves under lock; a late insert of a cancelled id fails'],
  ['C3 commit and rollback of the edit path are each resolved by /cart/outcome and reported the same on every device'],
  ['C4 mismatched scope or payload never discloses the outcome, writes or replays'],
  ['C5 a failed pending save dispatches nothing and leaves no lease'],
  ['C6 an edit replay is bound to the exact original line, shown, quantity and revision; any other payload is refused'],
  ['S1 switch-off with pending totals: mutations stay off; legacy ownedCart and savedCartView do not restore stale amounts; reload and device B fail closed'],
  ['S2 flag mismatch (edit on without transfer proof, or transfer off with edit on): same fail-closed rule as S1'],
  ['S3 pristine transfer-only install (module absent, no schema, no migration row) keeps its previous reads'],
  ['S4 edit off (module absent): no migration row, no schema, no reconcile job and no automatic clearing run'],
  ['R1 regression: default, guest and supplier behaviour are unchanged'],
  // Astra's Interface v1.1 switch-off and migration disposition.
  ['L1 lifecycle: a transfer-only DB later enabled runs the gated migration; no silent enable and no history edit'],
  ['L2 lifecycle: never-installed and previously-enabled-now-switched-off are distinguished; switch-off drops and clears no state'],
  ['L3 (S v1.2, deviation from a boot refusal, flagged to Astra) registered and never migrated: edit routes 404, legacy reads unchanged; drop the fence trigger only, or drop one table: incomplete, edit 404 and GET 409 CART_TOTALS_UNCONFIRMED; restore and migrate: complete, edit works'],
  ['L4 a 409 CART_TOTALS_UNCONFIRMED keeps the retrieved pointer and pendingEdit (totals-only failure)'],
  ['L5 disabled or mismatched reads show a safe read-failed panel with plain retry and sign-out, and no mutating form'],
  ['L6 enabled with pending totals still renders quantities and Update totals; a coherent verified read cannot race a new pending generation'],
  ['L7 genuine revoke, flag mismatch or sign-out wins over a totals-only failure'],
  ['L8 second device without pendingEdit shows no lines and no private outcome'],
  ['L9 adopted and retrieved carts under switch-off, in both mismatch directions (edit flag on with transfer off; transfer on with edit flag off)'],
  ['L10 retry and normal enabled recovery after switch-on both work; proof-off controls are unchanged'],
  ['L11 (S lifecycle) the edit flag set without the transfer proof: medusa-config refuses startup'],
  ['L12 (S lifecycle) transfer-only, then enabled: normal db:migrate applies the module; then disabled: the module is unregistered, nothing is dropped, and history stays as it was'],
  // Addendum A (approved): one disposable DB, one sequence, plus mismatch, partial-schema and concurrent-revoke cases.
  ['LC1 one disposable DB: pristine transfer-only, then enable and migrate, then pending, then disable, then re-enable; no duplicate migration, no history edit, no pending loss; complete requires the history row Migration20261229000100 in mikro_orm_migrations (name unobserved on the stack, to confirm here)'],
  ['R2 (S) lease and reason codes are exactly stock, stale, unavailable, cart, busy, replay, unconfirmed and expired'],
  // Addendum B: prove the actual loader refusal, not only the 404.
  ['LD1 (Addendum B) medusa start with the module registered and the schema absent or incomplete: the module loader refuses startup (its own error, not a 404 on a route)'],
  ['LD2 (Addendum B) db:migrate (migrationOnly) never runs the module loader, so it still applies the migration on a fresh or transfer-only target and does not refuse'],
  ['LC2 both flag mismatches (binding off with edit on; transfer off with edit on) refuse before startup, or fail closed'],
  ['LC3 partial schema or a disabled fence trigger is incomplete: no edit route and no job; it never counts as pristine'],
  ['LC4 partial, unreadable or inconsistent migration history never counts as pristine'],
  ['LC5 exactly CART_TOTALS_UNCONFIRMED 409 is handled as a totals-only failure; an unrelated failure is not treated the same way'],
  ['LC6 enabled startup with a missing schema refuses service after the migration phase and never blocks db:migrate'],
  ['LC7 a concurrent edit and revoke while pending: access loss wins before the pendingEdit shortcut; no outcome is shown in the access state'],
]

for (const [name] of cases) {
  test(name, () => {
    missing()
    // Assertions are added once S's interface is on the base. Until then this test cannot pass.
    assert.fail('assertion not yet written: awaiting S interface')
  })
}
