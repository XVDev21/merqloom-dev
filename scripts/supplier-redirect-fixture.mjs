// SUPPLIER-REDIRECT (Q, Milestone A): one synthetic supplier buyer for the disposable proof stack. Runs only inside the worker that
// scripts/dx-a-runner.mjs --supplier-redirect starts, against the throwaway mq203a_proof database and example.test accounts.
//   node scripts/supplier-redirect-fixture.mjs buyer   registers the buyer and writes the state file (mode 0600); prints no credentials
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const backend = 'http://127.0.0.1:19001'
export const statePath = '/tmp/supplier-redirect-fixture.json'
export const handle = 'organizer-pouch'
export const productPage = `/store/${handle}`
// The supplier publishable key is the MQ-203a proof key that the supplier seed records; it is never the default key.
export const supplierKeyPath = '/tmp/c5b-fixture.json'

export async function supplierBuyer({
  read = readFileSync, write = writeFileSync, fetchImpl = fetch, origin = backend,
  random = () => randomBytes(6).toString('hex'), secret = () => randomBytes(24).toString('hex'),
} = {}) {
  const { publishableKey } = JSON.parse(read(supplierKeyPath, 'utf8'))
  if (typeof publishableKey !== 'string' || !/^pk_[A-Za-z0-9]+$/.test(publishableKey)) throw new Error('no supplier publishable key')
  const email = `supplier-redirect-${random()}@example.test`
  const password = secret()
  const call = async (path, body, headers = {}) => {
    const answer = await fetchImpl(origin + path, { method:'POST', headers:{ 'content-type':'application/json',
      'x-publishable-api-key':publishableKey, ...headers }, body:JSON.stringify(body) })
    if (answer.status !== 200) throw new Error(`${path} answered ${answer.status}`)
    return answer.json()
  }
  const registered = await call('/auth/customer/emailpass/register', { email, password })
  await call('/store/customers', { email, first_name:'Synthetic', last_name:'Supplier' },
    { authorization:'Bearer ' + registered.token })
  write(statePath, JSON.stringify({ publishableKey, handle, productPage, supplierBuyer:{ email, password } }), { mode:0o600 })
  return { handle, productPage }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] !== 'buyer') throw new Error('usage: node scripts/supplier-redirect-fixture.mjs buyer')
  await supplierBuyer()
  console.log('supplier buyer ready (credentials stay in the disposable state file)')
}
