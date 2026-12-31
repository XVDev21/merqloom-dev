#!/usr/bin/env node
// CI-T: run every test file that needs no live stack, database, Docker or network. A new scripts/*.test.mjs runs here
// without being listed; leaving one out takes an entry below, with its reason. Run after `pnpm build`.
//   node scripts/ci-offline-tests.mjs          run them
//   node scripts/ci-offline-tests.mjs --list   only say what would run and what would not
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'

export const excluded = {
  'c5b-dispatch-sequences.test.mjs':'declares no test outside the groups of scripts/c5b-runner.mjs',
  'c1-bootstrap.test.mjs':'needs a disposable backend and PostgreSQL (MERQLOOM_C1_DISPOSABLE)',
  'c1-ownership.test.mjs':'needs a disposable PostgreSQL and the synthetic buyer issuer',
  'c1-receipt.test.mjs':'needs a disposable backend, PostgreSQL and Redis, and starts the storefront',
  'c6-faults.test.mjs':'declares no test outside the worker of scripts/c6-runner.mjs',
  'c6-journeys.test.mjs':'runs only inside the worker of scripts/c6-runner.mjs',
  'dx-o-orders.api.test.mjs':'needs the live stack of scripts/dx-a-runner.mjs --orders',
  'dx-p-supplier.api.test.mjs':'needs the live stack of scripts/dx-a-runner.mjs --supplier',
  'profile-route-db.test.mjs':'needs a disposable PostgreSQL with a seeded bound buyer; no runner seeds one yet (PROFILE)',
  'address-book-route-db.test.mjs':'runs only inside the dx-a worker after the profile DB file (B1-Q2), against the disposable PostgreSQL',
  'saved-route-db.test.mjs':'runs only inside the dx-a worker after the profile DB file (B1-Q2), against the disposable PostgreSQL',
  'ux003-catalog.test.mjs':'writes a catalog to a real PostgreSQL through medusa exec',
}
// Files that need a live stack except for the named tests, which only read the source.
export const only = {
  'mq401-headers.test.mjs':'every page and route of the source has a row',
  'mq401-limits.test.mjs':'every POST route of the source has a row',
}

// Files whose offline part runs only when its stage is named.
export const stages = { 'merchant-google-api.test.mjs':{ MG_API_STAGE:'pure' } }

export function plan(files, scripts) {
  const named = new Set(Object.values(scripts).flatMap(command => [...command.matchAll(/scripts\/([\w.-]+\.test\.mjs)/g)].map(match => match[1])))
  for (const name of [...Object.keys(excluded), ...Object.keys(only), ...Object.keys(stages)]) {
    if (!files.includes(name)) throw new Error(`${name} is listed but does not exist; remove the entry`)
    if (named.has(name)) throw new Error(`${name} is listed and also run by a root script`)
  }
  return {
    run:files.filter(file => !named.has(file) && !excluded[file])
      .map(file => ({ file, args:only[file] ? [`--test-name-pattern=^${only[file]}$`] : [], extra:stages[file] ?? {} })),
    elsewhere:files.filter(file => named.has(file)),
    left:files.filter(file => excluded[file]).map(file => ({ file, reason:excluded[file] })),
  }
}

// Only these reach a test, so no database address or proof switch from the job can turn a skipped suite into a live one.
const passed = ['PATH', 'HOME', 'CI', 'MERQLOOM_CHECKOUT_MODE', 'MERQLOOM_TEST_DISPOSABLE', 'MEDUSA_DISABLE_TELEMETRY', 'NEXT_TELEMETRY_DISABLED']

export function runFile(path, args = [], extra = {}) {
  const env = { ...Object.fromEntries(passed.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])), ...extra }
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-concurrency=1', ...args, path],
    { env, encoding:'utf8', timeout:120_000, maxBuffer:32 * 1024 ** 2 })
  // Node exits 0 when nothing ran and lists the file itself as one passing test. Both count as nothing here.
  const empty = /^✔ \S*\.test\.mjs \(/m.test(result.stdout ?? '')
  const count = name => empty ? 0 : Number(new RegExp(`^ℹ ${name} (\\d+)$`, 'm').exec(result.stdout ?? '')?.[1] ?? 0)
  const pass = count('pass'), fail = count('fail'), skipped = count('skipped')
  // A named test (`only`) must really have passed.
  const ran = args.length ? pass > 0 : pass + fail + skipped > 0
  return { ok:result.status === 0 && ran, pass, fail, skipped, output:(result.stdout ?? '') + (result.stderr ?? '') }
}

function main() {
  const root = new URL('../', import.meta.url)
  process.chdir(fileURLToPath(root))
  const { run, elsewhere, left } = plan(readdirSync('scripts').filter(name => name.endsWith('.test.mjs')).sort(),
    JSON.parse(readFileSync('package.json', 'utf8')).scripts)
  const list = process.argv.includes('--list')
  const total = { pass:0, fail:0, skipped:0 }, failed = []
  for (const { file, args, extra } of run) {
    if (list) { console.log(`run      ${file}${args.length ? ` (only: ${only[file]})` : ''}`); continue }
    const result = runFile(`scripts/${file}`, args, extra)
    for (const name of Object.keys(total)) total[name] += result[name]
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${file}: ${result.pass} passed, ${result.fail} failed, ${result.skipped} skipped` +
      `${args.length ? ` (only: ${only[file]})` : ''}`)
    if (!result.ok) { failed.push(file); console.log(result.output) }
  }
  for (const { file, reason } of left) console.log(`excluded ${file}: ${reason}`)
  console.log(`${run.length} files ${list ? 'would run' : 'run'}, ${left.length} excluded, ${elsewhere.length} run by the root test scripts.`)
  if (!list) console.log(`${total.pass} tests passed, ${total.fail} failed, ${total.skipped} skipped (a skipped test waits for a stack or database).`)
  if (failed.length) { console.log('Failed: ' + failed.join(', ')); process.exitCode = 1 }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
