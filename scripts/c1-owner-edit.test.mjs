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
  ['F2 (S §7) edit flag on: found answer adds totals, revision and lines; keys are pinned for the flag-on shape'],
  ['N1 (S §7) native refusals: P refusal is 409 CART_EDIT_REFUSED; reserved merqloom_owner_edit is 400 RESERVED_FIELD on three routes'],
  ['A7 failed resolver is unknown absent definitive evidence and implies no success'],
  ['A8 a refresh for an old revision never clears newer pending work'],
  ['A9 pending status persists across reload and devices, cleared only by a verified refresh for the current revision'],
  ['A10 sign-out or revoke during an edit gives access lost, with no edit controls and guaranteed cleanup'],
  ['A11 after an edit, line totals and subtotal match the new quantity; no old totals while unverified'],
  ['A12 proof off: no grant and no change to native behaviour'],
  ['A13 a synthetic log canary appears in no log layer'],
  ['A14 (O5, O6) a writer held past expires_at is unknown on every device; a commit is refused and rolls back; the next tick gives no-write'],
  ['A15 (O7) a held writer that rolls back is no-write once the tick sees cancelled_at committed'],
  ['A16 (corrected per Astra) no wall-clock bound from TTL or session end; unknown while held; time to first eligible pass measured after release'],
  ['A17 (O8) a writer committed before expires_at is written in the shared DB state'],
  ['A18 (O10) a GET writes nothing and never resolves a lease'],
]

for (const [name] of cases) {
  test(name, () => {
    missing()
    // Assertions are added once S's interface is on the base. Until then this test cannot pass.
    assert.fail('assertion not yet written: awaiting S interface')
  })
}
