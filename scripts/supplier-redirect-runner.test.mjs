// SUPPLIER-REDIRECT (Q, Milestone A): structure of the opt-in --supplier-redirect branch in scripts/dx-a-runner.mjs, and the guards.
// Offline: the runner is read as text and never started, and the guards are pure functions.
//   node --test scripts/supplier-redirect-runner.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { guestMemoryOk, hostMemoryOk, supplierInputsOk, supplierVerdict } from './supplier-redirect-guards.mjs'

const runner = readFileSync(fileURLToPath(new URL('./dx-a-runner.mjs', import.meta.url)), 'utf8')
const worker = runner.slice(runner.indexOf('const workerScript'), runner.indexOf('async function main'))
const branch = runner.slice(runner.indexOf('} else if (redirect)'), runner.indexOf('} else if (auth01)'))

test('the flag is its own opt-in: --supplier stays DX-P and the usage names --supplier-redirect', () => {
  assert.match(runner, /const redirect = args\.length === 1 && args\[0\] === '--supplier-redirect'/)
  assert.match(runner, /const supplier = args\.length === 1 && args\[0\] === '--supplier'/) // DX-P unchanged
  assert.match(runner, /!prices && !redirect\)/)
  assert.match(runner, /\| --prices \| --supplier-redirect\]/)
})

test('the branch reads the supplier spec from the committed HEAD and runs it as phase supplier', () => {
  assert.match(runner, /redirect \? 'supplier-redirect' : supplier \? 'dx-p' : 'dx-a'/)
  assert.match(branch, /value = resultOf\(output\)/)
  assert.match(branch, /const verdict = supplierVerdict\(value\)/)
  assert.match(branch, /phase:'supplier', side:'after', before:false/)
  assert.ok(!/console\.log\([^)]*(password|supplierBuyer)/.test(branch), 'the password is never logged')
})

test('the worker has its own stack and storefront steps, separate from DX-P and the default stack', () => {
  assert.match(worker, /supplier-redirect-stack\)/)
  assert.match(worker, /supplier-redirect-storefront\)/)
  assert.match(worker, /db=mq203a_proof/) // the routing-proof database, not the DX-P or C6 database
  assert.match(worker, /MERQLOOM_SUPPLIER_ROUTING_PROOF=true/)
  assert.match(worker, /MERQLOOM_MQ203A_DISPOSABLE=yes/)
  assert.match(worker, /SUPPLIER_FRESHNESS_MS=86400000/)
  assert.match(worker, /run_exec redirect-step\.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=init-operation/)
  assert.match(worker, /run_exec redirect-step\.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=link/)
  assert.match(worker, /run_exec redirect-step\.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=import MQ203A_IMPORT_KEY=routing-redirect MQ203A_IMPORT_QUANTITY=1000/)
  assert.match(worker, /run_exec redirect-step\.ts REDIRECT_STEP=seed REDIRECT_SEED=yes/)
  assert.match(worker, /MERQLOOM_SUPPLIER_BUYER_PROOF=true/)
  assert.match(worker, /MERQLOOM_SUPPLIER_BUYER_KEY="\$\(sfact publishableKey\)"/)
})

test('the supplier storefront runs the commercial profile with the C6 journey proof, so checkout currency is usd after the seed', () => {
  const storefront = worker.slice(worker.indexOf('supplier-redirect-storefront)'), worker.indexOf('  storefront) #'))
  assert.match(storefront, /MERQLOOM_BOOTSTRAP_PROFILE=commercial/)
  assert.match(storefront, /MERQLOOM_C6_JOURNEY_PROOF=yes/)
  assert.match(storefront, /MERQLOOM_TEST_DISPOSABLE=yes/)
})

test('the backend stack keeps the commercial profile and the C6 flag off: the mq202 location migration skips under commercial, and the C6 guard is inert without the combined profile', () => {
  const stack = worker.slice(worker.indexOf('supplier-redirect-stack)'), worker.indexOf('supplier-redirect-storefront)'))
  assert.ok(!/MERQLOOM_BOOTSTRAP_PROFILE/.test(stack))
  assert.ok(!/MERQLOOM_C6_JOURNEY_PROOF/.test(stack))
})

test('the supplier-application proof is not set: it needs the DX-P database, which this run does not use', () => {
  assert.ok(!/MERQLOOM_SUPPLIER_APPLICATION_PROOF/.test(worker.slice(worker.indexOf('supplier-redirect-stack)'), worker.indexOf('supplier-redirect-storefront)'))),
    'the redirect stack must not set the application proof')
})

test('the buyer is created by the fixture file, which writes its state with mode 0600 and prints no credentials', () => {
  assert.match(worker, /node scripts\/supplier-redirect-fixture\.mjs buyer/)
  assert.ok(!/console\.log\(.*password/.test(readFileSync(fileURLToPath(new URL('./supplier-redirect-fixture.mjs', import.meta.url)), 'utf8')))
})

test('the memory guards run before the browser: 2 GiB on the host and 5 GiB in the guest', () => {
  assert.match(runner, /hostMemoryOk\(memoryBefore\.availableKiB\)/)
  assert.match(runner, /guestMemoryOk\(/)
  assert.match(runner, /supplierInputsOk\(/)
})

test('the run keeps the shared lock, the clean-tree check and the verified cleanup', () => {
  assert.match(runner, /mkdirSync\(lock\)/)
  assert.match(runner, /git\('status', '--porcelain'\)/)
  assert.match(runner, /cleanup\(\); console\.log\('Disposable containers, network and images removed; cleanup verified\.'\)/)
})

test('the password is read without echo: no stream() call carries the state file', () => {
  assert.match(runner, /spawnSync\('docker', \['exec', worker, 'cat', '\/tmp\/supplier-redirect-fixture\.json'\]/)
  assert.ok(!/stream\(\[[^\]]*supplier-redirect-fixture/.test(runner))
})

test('the memory pin of the earlier profile and prices runs now includes the redirect run', () => {
  assert.match(runner, /const memoryBefore = profile \|\| prices \|\| redirect \? sample\(\) : null/)
})

test('host memory: refuses below 2 GiB and refuses an unknown reading', () => {
  assert.equal(hostMemoryOk(2 * 1024 ** 2), true)
  assert.equal(hostMemoryOk(2 * 1024 ** 2 - 1), false)
  assert.equal(hostMemoryOk(null), false)
})

test('guest memory: reads MemAvailable from the worker and refuses below 5 GiB', () => {
  assert.equal(guestMemoryOk('MemTotal: 9000000 kB\nMemAvailable: 5242880 kB\n'), true)
  assert.equal(guestMemoryOk('MemAvailable: 5242879 kB\n'), false)
  assert.equal(guestMemoryOk('MemTotal: 9000000 kB\n'), false)
})

test('the supplier inputs need an example.test buyer and a product page on the store', () => {
  const good = { productPage:'/store/organizer-pouch', supplierBuyer:{ email:'supplier-redirect-1@example.test', password:'x' } }
  assert.equal(supplierInputsOk(good), true)
  assert.equal(supplierInputsOk({ ...good, productPage:'/store/a/../b' }), false)
  assert.equal(supplierInputsOk({ ...good, supplierBuyer:{ email:'a@real.example.org', password:'x' } }), false)
  assert.equal(supplierInputsOk(null), false)
})

test('the verdict passes only with an after-side supplier result and no findings', () => {
  assert.deepEqual(supplierVerdict({ phase:'supplier', side:'after', findings:[], seen:{} }), { ok:true })
  assert.equal(supplierVerdict({ phase:'supplier', side:'after', findings:['a'], seen:{} }).ok, false)
  assert.equal(supplierVerdict({ phase:'supplier', side:'before', findings:[], seen:{} }).ok, false)
  assert.equal(supplierVerdict(undefined).ok, false)
})

test('every worker step is named before it runs, and a failed fixture step reports through its result line', () => {
  assert.match(worker, /echo '== step: migrate'/)
  assert.match(worker, /echo "== step: \$\*"/)
  assert.match(worker, /rm -f \/tmp\/fixture\.log/) // a stale result line from the step before cannot pass for this one
  assert.match(worker, /grep -a REDIRECT_STEP_RESULT \/tmp\/fixture\.log/)
  assert.match(worker, /== step failed: \$\*/)
})

test('the seed the run uses names no payment provider: the simulator loads only under the C4 proof, which this database lacks', () => {
  const seed = readFileSync(fileURLToPath(new URL('./supplier-redirect-fixture.mjs', import.meta.url)), 'utf8')
  const seedSource = seed.slice(seed.indexOf('export const redirectSeedSource'), seed.indexOf('// Redacts credentials'))
  assert.ok(!/mq-sim|payment_providers|providerId/.test(seedSource), 'the redirect seed touches no payment provider')
  assert.match(seedSource, /updateRegionsWorkflow\(container\)\.run\(\{ input:\{ selector:\{ id:region\.id \}, update:\{ currency_code:'usd' \} \} \}\)/)
  assert.match(seedSource, /REDIRECT_SEED !== 'yes'/)
  // medusa-config loads the mq-sim provider only under the C4 flag, so the stack must not set it or the combined profile.
  const stack = worker.slice(worker.indexOf('supplier-redirect-stack)'), worker.indexOf('supplier-redirect-storefront)'))
  assert.ok(!/MERQLOOM_C4_PAYMENT_PROOF|MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF|MERQLOOM_SUPPLIER_DISPATCH_PROOF/.test(stack))
  assert.ok(!/c6-seed/.test(worker), 'the C6 seed is not used by this run')
})

test('the step wrapper reports one result line with the error name, code and a redacted message, then rethrows', async () => {
  const { redirectStepSource, redactLiteral } = await import('./supplier-redirect-fixture.mjs')
  assert.match(redirectStepSource, /console\.log\('REDIRECT_STEP_RESULT '/)
  assert.match(redirectStepSource, /code: typeof failure\.code === 'string'/)
  assert.match(redirectStepSource, /\n    throw error\n/)
  assert.match(redirectStepSource, /text\.replace\(\/\(postgres/)
  const redact = eval(redactLiteral)
  assert.equal('postgres://postgres:s3cr3t@postgres:5432/x'.replace(redact, '$1***@'), 'postgres://***@postgres:5432/x')
  assert.equal('no url here'.replace(redact, '$1***@'), 'no url here')
})

test('a failed browser phase prints its own error, redacted and capped, and stderr too', () => {
  const branch = runner.slice(runner.indexOf('} else if (redirect)'), runner.indexOf('} else if (auth01)'))
  assert.match(branch, /const secrets = \[state\.supplierBuyer\.password\]/)
  assert.match(branch, /out:'\/work\/out'/) // the spec writes its screenshot where the run copies shots from
  assert.match(branch, /try \{ value = resultOf\(output\) \} catch \(error\) \{/)
  assert.match(branch, /failureExcerpt\(output, secrets\)/)
  assert.match(branch, /if \(ran\.stderr\) console\.log\(`browser stderr, redacted and capped:\\n\$\{redactSecrets\(ran\.stderr, secrets\)/)
  assert.match(branch, /throw error\n/)
})

test('the spec takes a screenshot of the page at the failure point, and a failed screenshot never hides the error', () => {
  const spec = readFileSync(fileURLToPath(new URL('./supplier-redirect-browser.js', import.meta.url)), 'utf8')
  assert.match(spec, /current\.screenshot\(\{ path: `\$\{out\}\/supplier-failure-/)
  assert.match(spec, /\.catch\(\(\) => \{\}\)/)
  assert.match(spec, /current = surface/)
})

test('redaction removes the synthetic password from a sample error, literal and URL-encoded, and never leaks a partial prefix', async () => {
  const { failureExcerpt, redactSecrets, excerptLimit } = await import('./supplier-redirect-guards.mjs')
  const password = 'S3cr/et pw+1'
  const encoded = encodeURIComponent(password)
  const error = `### Error\nTypeError: rejected ${password} at /store/account/sign-in?x=${encoded}\n    at run (spec.js)\n`
  const out = redactSecrets(error, [password])
  assert.ok(!out.includes(password) && !out.includes(encoded), 'neither form survives')
  assert.equal(out.split('[redacted]').length - 1, 2)
  assert.ok(!failureExcerpt(error, [password]).includes('S3cr'), 'a partial prefix is dropped too')
  // A long output with the password on the cap boundary: the excerpt is capped and holds no part of the password.
  const long = '### Error\n' + 'x'.repeat(excerptLimit - 20) + password + 'y'.repeat(500)
  const capped = failureExcerpt(long, [password])
  assert.ok(capped.length <= excerptLimit)
  assert.ok(!capped.includes('S3cr') && !capped.includes('pw+1') && !capped.includes(encoded.slice(0, 6)))
  // Without an Error block the tail is used; without a secret, nothing is removed.
  assert.equal(failureExcerpt('plain tail', []), 'plain tail')
})
