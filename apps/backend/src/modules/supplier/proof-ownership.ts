import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { MedusaError } from '@medusajs/framework/utils'
import { database, type Database } from './import-audit'
import { proofDatabaseNames, requireProofDatabase } from './routing-proof-target'

type Operation = { supplier_id: string; kind: 'checkout' | 'import' | 'reconcile' | 'dispatch'; target: string }
type Owner = Operation & { id: string; stock_expired: boolean }
const ownership = new AsyncLocalStorage<Owner>()
const operations = 'supplier_proof_operation'
const ownerColumns = ['id', 'supplier_id', 'kind', 'target', 'stock_expired'] as const

export const operationConflict = () => new MedusaError(MedusaError.Types.CONFLICT, 'Supplier operation is busy or requires reconciliation.')

export async function recordProofStockExpiry(db: Database, ownerId: string) {
  const changed = await db<Owner>(operations).where({ id: ownerId, kind: 'checkout' }).update({ stock_expired: true })
  if (changed !== 1) throw operationConflict()
}

export async function assertProofOwnership(db: Database, ...allowed: Operation[]) {
  const owner = ownership.getStore()
  if (!owner || !allowed.some(operation => operation.kind === owner.kind &&
      operation.supplier_id === owner.supplier_id && operation.target === owner.target) ||
      !await db<Owner>(operations).where({ id: owner.id, supplier_id: owner.supplier_id, kind: owner.kind, target: owner.target }).first('id')) {
    throw operationConflict()
  }
}

export async function withProofGate<T>(container: MedusaContainer, supplierId: string, run: (gate: Database) => Promise<T>) {
  requireProofDatabase(process.env)
  return database(container).transaction(async trx => {
    const { rows: [gate] } = await trx.raw(
      'select current_database() as database, pg_try_advisory_xact_lock(hashtext(?), hashtext(?)) as acquired',
      [operations, supplierId],
    )
    if (!proofDatabaseNames().includes(gate.database)) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Dedicated proof database required.')
    if (!gate.acquired) throw operationConflict()
    return run(trx)
  })
}

export async function withProofOwnership<T>(
  container: MedusaContainer, operation: Operation, run: (settle: () => void, owner: Owner, gate: Database) => Promise<T>, recovery = false,
): Promise<T> {
  const db = database(container)
  const outcome = await withProofGate(container, operation.supplier_id, async trx => {
    // Commit independently from the gate transaction so a lost connection or
    // worker leaves a durable record that prevents normal takeover.
    const owner = recovery
      ? await db<Owner>(operations).where(operation).first(...ownerColumns)
      : (await db<Owner>(operations).insert({ ...operation, id: randomUUID() })
        .onConflict('supplier_id').ignore().returning([...ownerColumns]))[0]
    if (!owner) throw operationConflict()
    let settled = false
    try {
      const value = await ownership.run(owner, () => run(() => { settled = true }, owner, trx))
      return { ok: true as const, value }
    } catch (error) {
      return { ok: false as const, error }
    } finally {
      if (settled) await trx(operations).where({ id: owner.id, supplier_id: owner.supplier_id }).delete()
    }
  })
  if (!outcome.ok) throw outcome.error
  return outcome.value
}
