#!/usr/bin/env node
// C2-I-S, C2-P-S, C2-Products P1 and C2-PUB-S combined proof: real Medusa production backend with Admin, real Next production storefront, a
// pass-through test proxy and a headless browser, on one disposable internal network with no published ports.
//   node scripts/c2-integration-runner.mjs                                   harness at HEAD only (no candidates)
//   node scripts/c2-integration-runner.mjs --app <sha> --browser <sha>       HEAD plus the candidates' reserved files
//   ... --focus publication    iteration only: prepare, the publication API stages and the publication browser phases
// Candidates are overlaid only inside the disposable worker; no checkout is changed. Every resource carries a unique
// label and is removed at the end, and the shared heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const base = '0a2253aa044a87db33b8f03b9d3c936b758f51fc'
// Each candidate may change only its paths in the C2-PUBLICATION contract v1 writer table (docs/handoffs/C2-PUBLICATION.md):
// app is Astra's C2-PUB-I, browser is Sonnet's C2-PUB-U.
const merchant = 'apps/storefront/src/app/(merchant)'
const publish = merchant + '/onboarding/publish'
const reserved = {
  app:[
    'apps/storefront/src/proxy.ts', merchant + '/actions.ts', merchant + '/session.ts', merchant + '/onboarding/page.tsx',
    merchant + '/onboarding/setup-panel.tsx', publish + '/page.tsx', publish + '/view.ts', publish + '/versions/page.tsx',
    publish + '/versions/[number]/page.tsx', 'apps/storefront/src/app/(preview)/onboarding/preview/page.tsx',
    'apps/storefront/src/app/store/page.tsx', 'apps/storefront/src/app/store/shop-identity.ts', 'scripts/merchant-publication-read.test.mjs',
  ],
  browser:[
    publish + '/publish-review.tsx', publish + '/version-list.tsx', publish + '/version-detail.tsx', publish + '/publish-review.module.css',
    'apps/storefront/src/app/store/shop-introduction.tsx', 'apps/storefront/src/app/store/shop-introduction.module.css',
    'scripts/merchant-publish-panel.test.mjs', 'scripts/merchant-publish-browser.js', 'docs/verification/C2-PUBLICATION-BROWSER.md',
    // Run 2 addendum (Astra 09:46 UTC, Xyrel): the client success banner that takes focus after server-action navigation.
    publish + '/publication-status.tsx',
  ],
}
const browserSpec = 'scripts/merchant-presentation-browser.js'
const productSpec = 'scripts/merchant-product-browser.js'
// Agreed with Sonnet (P1-U): one session, signed in during the first phase; revocation is final, so it runs last.
const productPhases = ['guide-product', 'guide-nojs', 'guide-matrix', 'guide-env-set', 'guide-env-unset', 'guide-draft', 'guide-price',
  'guide-unmanaged', 'guide-backorder', 'guide-nostock', 'guide-location', 'guide-source', 'guide-region', 'guide-shipping-php', 'guide-shipping', 'guide-preview',
  'guide-unpublished', 'guide-failures', 'guide-setup-down', 'guide-setup-malformed', 'guide-operator-context', 'guide-expired', 'guide-revoked']
// Agreed with Sonnet's browser spec (C2-P-U). Revocation is final for the single assignment, so expired and revoked
// run last. Each phase's backend and storefront profile and preparation are in journey below.
// The merged C2-I onboarding spec and its phases, rerun unchanged as a regression of the candidate app.
const legacySpec = 'scripts/merchant-setup-integrated-browser.js'
const legacyPhases = ['register', 'onboard', 'setup-down', 'recovered', 'setup-malformed', 'expired', 'off', 'revoked']
// Agreed with Sonnet (C2-PUB-U). Snapshots are immutable, so phases that need an unpublished shop start from a fresh
// disposable install; selection, availability and restore carry their state (and the guest cart) in order.
const publicationSpec = 'scripts/merchant-publish-browser.js'
const publicationPhases = ['pub-gate', 'pub-ready', 'pub-selection', 'pub-availability', 'pub-restore', 'pub-restore-blocked', 'pub-history',
  'pub-replay', 'pub-stale', 'pub-nojs', 'pub-matrix', 'pub-failures', 'pub-off', 'pub-expired', 'pub-revoke']
const freshPhases = new Set(['pub-gate', 'pub-replay', 'pub-stale', 'pub-nojs'])
const phases = ['off-both-off', 'off-setup-only', 'off-presentation-only', 'editor-empty', 'save-and-preview', 'save-nojs',
  'validation', 'preview-empty', 'preview-ready', 'preview-caps', 'conflict', 'proxy-failures', 'public-parity', 'matrix',
  'expired', 'revoked']

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c2-integration=' + id
const namespace = 'c2i-opus-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const browser = namespace + '-browser'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c2-heavy.lock')

function candidate(kind, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`--${kind} needs a full 40-character commit SHA`)
  git('cat-file', '-e', sha + '^{commit}')
  git('merge-base', '--is-ancestor', base, sha)
  const changes = git('diff', '--name-status', '--no-renames', base, sha).split('\n').filter(Boolean).map(line => line.split('\t'))
  for (const [status, path] of changes) {
    if (!reserved[kind].includes(path)) throw new Error(`${kind} candidate ${sha.slice(0, 7)} changes ${path}, outside its reservation`)
    if (status === 'D') throw new Error(`${kind} candidate ${sha.slice(0, 7)} deletes ${path}`)
  }
  return { sha, files:changes.map(([, path]) => path).filter(path => !path.startsWith('docs/')) }
}

function parse(argv) {
  const focus = argv.length >= 2 && argv.at(-2) === '--focus' ? argv.at(-1) : null
  if (focus !== null && focus !== 'publication') throw new Error('Only --focus publication is supported')
  const rest = focus ? argv.slice(0, -2) : argv
  if (rest.length === 0) return { focus }
  if (rest.length !== 4 || rest[0] !== '--app' || rest[2] !== '--browser') throw new Error('Usage: [--app <sha> --browser <sha>] [--focus publication]')
  return { focus, app:candidate('app', rest[1]), browser:candidate('browser', rest[3]) }
}

// Long steps stream their output; the worker script is the only thing that runs inside the containers.
let child
let interrupted = false
function stream(args, { timeout = 1_800_000, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    let output = ''
    child = spawn('docker', args, { cwd, stdio:['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    const relay = target => chunk => { if (capture) output += chunk; target.write(chunk) }
    child.stdout.on('data', relay(process.stdout))
    child.stderr.on('data', relay(process.stderr))
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve(output)
      else reject(Object.assign(new Error(`${args.slice(-2).join(' ')} failed`), { output }))
    })
  })
}
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/c2-integration.sh', name, ...args])
}
const cli = (...args) => stream(['exec', '-w', '/work', browser, 'playwright-cli', ...args], { timeout:900_000, capture:true })

async function main() {
  const { focus, ...candidates } = parse(process.argv.slice(2))
  const full = focus === null
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: harness HEAD ${head}; base ${base}${full ? '' : '; FOCUS ' + focus + ' (iteration only, not acceptance evidence)'}`)
  for (const [kind, value] of Object.entries(candidates)) {
    console.log(`Inputs: ${kind} candidate ${value.sha}`)
    for (const path of value.files) console.log(`  ${git('rev-parse', `${value.sha}:${path}`)}  ${path}`)
  }
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} opus C2-PUB-S ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c2i-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    if (candidates.browser) {
      // Network is used only while building this image; at run time the browser shares the worker's internal namespace.
      const recipe = [
        `FROM ${dependencies}`,
        'RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
        'RUN npm install --global @playwright/cli@0.1.24',
        'WORKDIR /work',
        `RUN mkdir -p .playwright scripts out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
      ].join('\n')
      docker(['build', '--label', label, '-t', namespace + ':browser', '-'], { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    }

    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:`postgres://postgres:${password}@postgres:5432/mq_c2_setup?sslmode=disable`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_MERCHANT_ADMIN_ORIGIN:'http://127.0.0.1:19000',
      MEDUSA_BACKEND_URL:'http://127.0.0.1:19100',
      C2_I_WORKER:'yes',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19000',
      AUTH_CORS:'http://127.0.0.1:19000,http://127.0.0.1:8000',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_c2_setup', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    for (const value of Object.values(candidates)) {
      if (value.files.length) docker(['cp', '-', worker + ':/workspace'], { input:archive(value.sha, value.files), timeout:120_000 })
    }
    writeFileSync(join(scratch, 'c2-integration.sh'), workerScript)
    docker(['cp', join(scratch, 'c2-integration.sh'), worker + ':/tmp/c2-integration.sh'])

    await step('prepare')
    if (full) {
      await step('start-backend')
      await step('presentation', 'absent')
      await step('presentation', 'closed')
      await step('start-proxy')
      await step('start-storefront', 'on')
      await step('suite')
      await step('suite', 'on')
      await step('start-storefront', 'off')
      await step('suite', 'off')
      await step('start-storefront', 'on')
      await step('suite', 'revoke')
      results.push('HTTP suite: guard, on, off and revoke stages passed')

      // C2-P-S: a fresh install, the default-off and refusal checks, the guarded migration, then the producer suite.
      await step('reset')
      await step('presentation', 'absent')
      for (const profile of ['none', 'presentation-only', 'setup']) {
        await step('start-backend', profile)
        await step('presentation', 'closed')
      }
      await step('halt-backend')
      await step('migrate-presentation', 'refused')
      await step('presentation', 'absent')
      await step('mark-presentation')
      await step('migrate-presentation', 'applied')
      await step('presentation', 'refuse')
      await step('start-backend', 'both')
      await step('presentation', 'api')
      await step('start-backend', 'setup')
      await step('presentation', 'closed', '1')
      results.push('Presentation API: absent by default, closed in four profiles, guarded migration, refusal, producer suite, data preserved when disabled')

      // C2-Products P1-S on a fresh install with both proofs: the configured Admin origin is an adversarial input.
      await step('reset')
      await step('mark-presentation')
      await step('migrate-presentation', 'applied')
      await step('start-backend', 'both')
      await step('start-proxy')
      for (const [storefront, label] of [['both', 'configured'], ['both-admin-sentinel', 'sentinel'], ['both-admin-unset', 'unset']]) {
        await step('start-storefront', storefront)
        await step('product', 'surfaces', label)
      }
      await step('start-storefront', 'both')
      await step('product', 'actions')
      // P1-H: public retail is the same with and without a merchant session (disposable USD retail with the scoped key).
      await step('start-storefront', 'both-retail')
      await step('product', 'retail')
      await step('start-storefront', 'both')
      await step('product', 'api')
      results.push('Products P1 boundary: documents, RSC, actions, headers and failures carry no Admin destination; origin-invariant output; actor and same-email isolation; retail parity with and without a merchant session; operator transitions including PHP-only and USD delivery; published-only visibility; no writes; revocation')
    }

    // C2-PUB-S on a fresh install: absent by default; an empty 404 in every profile without the proof or without the
    // marker; the guarded migration refuses without the marker; refusal of invalid configurations; the producer suite;
    // snapshots preserved when disabled; then the revoke fence on its own fresh install.
    await step('reset')
    await step('mark-presentation')
    await step('migrate-presentation', 'applied')
    await step('publication', 'absent')
    for (const profile of ['none', 'setup', 'both', 'publish']) {
      await step('start-backend', profile)
      await step('publication', 'closed')
    }
    await step('halt-backend')
    await step('migrate-publication', 'refused')
    await step('publication', 'absent')
    await step('mark-publication')
    await step('migrate-publication', 'applied')
    await step('publication', 'refuse')
    await step('start-backend', 'publish')
    await step('publication', 'api')
    await step('start-backend', 'both')
    await step('publication', 'closed', '14')
    await step('reset')
    await step('mark-presentation')
    await step('migrate-presentation', 'applied')
    await step('mark-publication')
    await step('migrate-publication', 'applied')
    await step('start-backend', 'publish')
    await step('publication', 'fence')
    results.push('Publication API: absent by default, closed in four profiles and without the marker, guarded migration, refusal, producer suite (vectors, replay, conflicts, readiness, policy scope, drift, restore, immutability, history, byte bound, revocation), snapshots preserved when disabled, revoke fence before a first publication and after a synthetic reopen')

    if (full && candidates.browser) {
      // C2-I regression first: the merged eight-phase onboarding spec from this harness, against the candidate app with
      // the presentation proof off, on its own fresh install and browser session.
      await step('reset')
      await step('start-backend', 'setup')
      await step('start-proxy')
      await step('start-storefront', 'setup-only')
      await step('prep', 'operator')
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      // Under P1 the browser specs are Sonnet's reserved files: always the browser candidate's revision.
      docker(['cp', '-', browser + ':/work'], { input:archive(candidates.browser.sha, [legacySpec]) })
      await cli('open')
      const legacyPrepare = {
        onboard:() => step('prep', 'assign'),
        'setup-down':() => step('prep', 'kit'),
        recovered:() => step('prep', 'restore'),
        'setup-malformed':() => step('proxy', 'version2'),
        expired:async () => { await step('proxy', 'pass'); await step('prep', 'expire') },
        off:() => step('start-storefront', 'both-off'),
        revoked:async () => { await step('start-storefront', 'setup-only'); await step('prep', 'revoke') },
      }
      try {
        for (const phase of legacyPhases) {
          await legacyPrepare[phase]?.()
          const path = phase === 'register' ? '/sign-in' : '/onboarding'
          console.log(`\n== C2-I browser phase: ${phase}`)
          await cli('goto', `http://127.0.0.1:8000${path}?phase=${phase}`)
          const output = await cli('run-code', '--filename=' + legacySpec).catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`C2-I browser phase ${phase} failed`)
          results.push(`C2-I browser phase ${phase} passed (presentation off)`)
        }
      } finally {
        await cli('close').catch(() => {})
        const captures = join(handoffs, `c2-i-captures-${id}`)
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `C2-I browser captures copied to ${captures}` : 'No C2-I browser captures to copy')
        docker(['rm', '--force', browser])
      }

      // A fresh commercial install for the journey, with the presentation table migrated under both markers.
      await step('reset')
      await step('mark-presentation')
      await step('migrate-presentation', 'applied')
      await step('start-backend', 'none')
      await step('start-proxy')
      await step('start-storefront', 'both-off')
      for (const name of ['operator', 'applicant', 'other', 'assign', 'name']) await step('prep', name)
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      docker(['cp', '-', browser + ':/work'], { input:archive(candidates.browser.sha, [browserSpec]) })
      await cli('open')
      const profile = async (backend, storefront) => { await step('start-backend', backend); await step('start-storefront', storefront) }
      const prep = (...names) => names.reduce((done, name) => done.then(() => step('prep', name)), Promise.resolve())
      const prepare = {
        'off-setup-only':() => profile('setup', 'setup-only'),
        'off-presentation-only':() => profile('presentation-only', 'presentation-only'),
        'editor-empty':() => profile('both', 'both'),
        'preview-empty':() => prep('present'),
        'preview-ready':() => prep('kit-ready'),
        'preview-caps':() => prep('kit-big'),
        conflict:() => prep('present'),
        'public-parity':async () => { await prep('kit-mixed'); await step('start-storefront', 'account-usd') },
        matrix:() => step('start-storefront', 'both'),
        expired:async () => { await prep('present'); await prep('expire') },
        revoked:() => prep('revoke'),
      }
      try {
        for (const phase of phases) {
          await step('proxy', 'pass')
          await prepare[phase]?.()
          await step('proxy-reset')
          // The spec signs in during the first phase; /onboarding would redirect a signed-out browser and drop the query.
          const path = phase === phases[0] ? '/sign-in' : '/onboarding'
          console.log(`\n== browser phase: ${phase}`)
          await cli('goto', `http://127.0.0.1:8000${path}?phase=${phase}`)
          const output = await cli('run-code', '--filename=' + browserSpec).catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`Browser phase ${phase} failed`)
          results.push(`browser phase ${phase} passed`)
        }
      } finally {
        await cli('close').catch(() => {})
        const captures = join(handoffs, `c2-p-captures-${id}`)
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `Browser captures copied to ${captures}` : 'No browser captures to copy')
      }
    }
    if (full && candidates.browser) {
      docker(['rm', '--force', browser])
      await step('reset')
      await step('mark-presentation')
      await step('migrate-presentation', 'applied')
      await step('start-backend', 'both')
      await step('start-proxy')
      await step('start-storefront', 'both-retail')
      for (const name of ['operator', 'applicant', 'other', 'assign', 'name']) await step('prep', name)
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      docker(['cp', '-', browser + ':/work'], { input:archive(candidates.browser.sha, [productSpec]) })
      docker(['exec', browser, 'mkdir', '-p', ...productPhases.map(phase => '/work/out/' + phase)])
      await cli('open')
      const prep = (...names) => names.reduce((done, name) => done.then(() => step('prep', name)), Promise.resolve())
      // The phase interface agreed with Sonnet: each fixture starts from kit-clear, which restores region and location.
      const prepare = {
        'guide-product':() => prep('kit-clear'),
        'guide-env-unset':() => step('start-storefront', 'both-retail-admin-unset'),
        'guide-draft':async () => { await step('start-storefront', 'both-retail'); await prep('kit-p1-draft') },
        'guide-price':() => prep('op-publish'),
        'guide-unmanaged':() => prep('kit-p1-unmanaged'),
        'guide-backorder':() => prep('kit-p1-backorder'),
        'guide-nostock':() => prep('kit-p1-nostock'),
        'guide-location':() => prep('kit-p1-nolocation'),
        'guide-source':() => prep('kit-p1-source'),
        'guide-region':() => prep('kit-p1-region'),
        'guide-shipping-php':() => prep('kit-p1-shipping-php'),
        'guide-shipping':() => prep('kit-clear', 'kit-ready'),
        'guide-unpublished':() => prep('op-unpublish'),
        'guide-setup-down':() => prep('kit'),
        'guide-setup-malformed':async () => { await prep('restore'); await step('proxy', 'version2') },
        'guide-expired':() => prep('expire'),
        'guide-revoked':() => prep('revoke'),
      }
      try {
        for (const phase of productPhases) {
          await step('proxy', 'pass')
          await prepare[phase]?.()
          await step('proxy-reset')
          const path = phase === productPhases[0] ? '/sign-in' : '/onboarding'
          console.log(`\n== P1 browser phase: ${phase}`)
          await cli('goto', `http://127.0.0.1:8000${path}?phase=${phase}`)
          const output = await cli('run-code', '--filename=' + productSpec).catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`P1 browser phase ${phase} failed`)
          results.push(`P1 browser phase ${phase} passed`)
        }
      } finally {
        await cli('close').catch(() => {})
        const captures = join(handoffs, `c2-product-captures-${id}`)
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `P1 browser captures copied to ${captures}` : 'No P1 browser captures to copy')
      }
    }
    if (candidates.browser) {
      // C2-PUB-U phases on publish-retail with Astra's pages: one merchant session (signed in again after each fresh
      // install), a guest buyer context whose cookies persist in /work/out between phases, operator changes as prep only.
      docker(['rm', '--force', browser])
      const prep = (...names) => names.reduce((done, name) => done.then(() => step('prep', name)), Promise.resolve())
      let signedOut = true
      let opened = false
      const fresh = async () => {
        await step('reset')
        await step('mark-presentation')
        await step('migrate-presentation', 'applied')
        await step('mark-publication')
        await step('migrate-publication', 'applied')
        await step('start-backend', 'publish')
        await step('start-proxy')
        await prep('operator', 'applicant', 'other', 'assign', 'name', 'present', 'kit-pub-ready')
        await step('start-storefront', 'publish-retail')
        spawnSync('docker', ['exec', browser, 'rm', '-f', '/work/out/pub-buyer.json'], { cwd, timeout:60_000 })
        // The reinstall flushed Redis, so the browser's merchant cookie now names no session; a new browser session has
        // no cookies, and the spec signs in from /sign-in.
        if (opened) { await cli('close').catch(() => {}); await cli('open') }
        signedOut = true
      }
      await fresh()
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      docker(['cp', '-', browser + ':/work'], { input:archive(candidates.browser.sha, [publicationSpec]) })
      docker(['exec', browser, 'mkdir', '-p', ...publicationPhases.map(phase => '/work/out/' + phase)])
      await cli('open')
      opened = true
      const policyOn = () => prep('kit-pub-policy-on')
      const prepare = {
        'pub-gate':() => prep('kit-pub-policy-off'),
        'pub-ready':policyOn,
        'pub-selection':policyOn,
        // Readiness narrows across variants: the stock reason appears only once Natural is also at zero.
        'pub-availability':() => prep('kit-pub-walnut-zero', 'kit-pub-walnut-price', 'kit-pub-stock-zero'),
        'pub-restore-blocked':() => prep('kit-pub-policy-off'),
        'pub-history':() => prep('kit-pub-history12'),
        'pub-replay':policyOn,
        'pub-stale':policyOn,
        'pub-nojs':policyOn,
        'pub-matrix':() => prep('kit-pub-history12'),
        // pub-failures selects its own proxy modes from the pub-matrix state (live 12, policy on).
        'pub-off':() => step('start-storefront', 'publish-off'),
        'pub-expired':async () => { await step('start-storefront', 'publish-retail'); await prep('expire') },
        // pub-expired removed the merchant session: a new browser session lets the spec sign in as the revoked merchant.
        'pub-revoke':async () => { await cli('close').catch(() => {}); await cli('open'); signedOut = true; await prep('kit-pub-revoke') },
      }
      try {
        for (const phase of publicationPhases) {
          await step('proxy', 'pass')
          if (freshPhases.has(phase) && phase !== publicationPhases[0]) await fresh()
          await prepare[phase]?.()
          await step('proxy-reset')
          // A signed-out browser would be redirected from /onboarding and lose the phase; the spec signs in itself.
          const path = signedOut ? '/sign-in' : '/onboarding'
          signedOut = false
          console.log(`\n== publication browser phase: ${phase}`)
          await cli('goto', `http://127.0.0.1:8000${path}?phase=${phase}`)
          const output = await cli('run-code', '--filename=' + publicationSpec).catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`Publication browser phase ${phase} failed`)
          results.push(`publication browser phase ${phase} passed`)
        }
      } finally {
        await cli('close').catch(() => {})
        const captures = join(handoffs, `c2-pub-captures-${id}`)
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `Publication browser captures copied to ${captures}` : 'No publication browser captures to copy')
      }
    }
    console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
  } catch (error) {
    if (results.length) console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
    spawnSync('docker', ['exec', worker, 'bash', '/tmp/c2-integration.sh', 'logs'], { cwd, stdio:'inherit', timeout:60_000 })
    throw error
  } finally {
    try {
      const containers = docker(['ps', '-aq', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (containers.length) docker(['rm', '-fv', ...containers], { timeout:120_000 })
      const networks = docker(['network', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (networks.length) docker(['network', 'rm', ...networks])
      const images = docker(['image', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (images.length) docker(['image', 'rm', '-f', ...new Set(images)], { timeout:120_000 })
      if (docker(['ps', '-aq', '--filter', 'label=' + label]) || docker(['network', 'ls', '-q', '--filter', 'label=' + label])) {
        throw new Error('Proof resources remain')
      }
      console.log('Disposable containers, network and images removed; cleanup verified.')
    } finally {
      if (scratch) rmSync(scratch, { recursive:true, force:true })
      rmSync(join(lock, 'owner'), { force:true })
      rmdirSync(lock)
    }
  }
}

// Runs inside the worker only. Each long-lived process is its own session leader, so it is stopped by process group.
const workerScript = String.raw`
set -euo pipefail
cd /workspace
suite=scripts/merchant-setup-integration.test.mjs
launch() { # name, directory, command...
  local name=$1 dir=$2; shift 2
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >/tmp/"$name".log 2>&1 &)
  for _ in $(seq 50); do [ -s /tmp/"$name".pid ] && return 0; sleep 0.1; done
  echo "$name did not start"; exit 1
}
halt() {
  [ -s /tmp/"$1".pid ] || return 0
  local group; group=$(cat /tmp/"$1".pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/"$1".pid
}
ready() { # url, label
  node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.argv[1], { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' "$1" || { echo "$2 did not become ready"; tail -30 /tmp/"$2".log; exit 1; }
}
sql() { # database, statement
  node -e '
    const { Client } = require("./apps/storefront/node_modules/pg");
    (async () => {
      const url = new URL(process.env.DATABASE_URL); url.pathname = "/" + process.argv[1];
      const db = new Client({ connectionString:url.href });
      await db.connect();
      try { await db.query(process.argv[2]) } finally { await db.end() }
    })().catch(error => { console.error(error.message); process.exit(1) })
  ' "$1" "$2"
}
publishable_key() { # the single scoped disposable publishable key
  node -e '
          const { Client } = require("./apps/storefront/node_modules/pg");
          (async () => { const db = new Client({ connectionString:process.env.DATABASE_URL }); await db.connect();
            try { const { rows } = await db.query("select token from api_key where type = $1 and deleted_at is null and revoked_at is null", ["publishable"]);
              if (rows.length !== 1) process.exit(1); process.stdout.write(rows[0].token) } finally { await db.end() } })().catch(() => process.exit(1))'
}
install() {
  node scripts/container/wait-dependencies.cjs
  node scripts/container/bootstrap-preflight.cjs
  pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
  node scripts/container/bootstrap-preflight.cjs verify
  sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_setup = enabled"
}
case "$1" in
  prepare)
    install
    pnpm --dir apps/storefront lint
    pnpm --dir apps/storefront typecheck
    pnpm --dir apps/backend lint
    pnpm --dir apps/backend typecheck
    node --test scripts/merchant-setup-panel.test.mjs
    [ ! -f scripts/merchant-setup-read.test.mjs ] || node --test scripts/merchant-setup-read.test.mjs
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    [ -f apps/backend/.medusa/server/public/admin/index.html ] || { echo "Admin was not built"; exit 1; }
    [ -f apps/backend/.medusa/server/src/modules/merchant-presentation/presentation.js ] || { echo "Presentation module was not built"; exit 1; }
    node --test --test-reporter=spec scripts/merchant-presentation.test.mjs
    for file in scripts/merchant-presentation-panel.test.mjs scripts/merchant-presentation-read.test.mjs scripts/merchant-product-guide.test.mjs; do [ ! -f $file ] || node --test $file; done
    [ -f apps/backend/.medusa/server/src/modules/merchant-publication/publication.js ] || { echo "Publication module was not built"; exit 1; }
    node --test --test-reporter=spec scripts/merchant-publication.test.mjs
    for file in scripts/merchant-publish-panel.test.mjs scripts/merchant-publication-read.test.mjs; do [ ! -f $file ] || node --test $file; done
    node --test --test-reporter=spec scripts/merchant-product-boundary.test.mjs
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    ;;
  start-backend) # profile: setup (default) | both | presentation-only | none | publish
    halt backend
    profile=setup; [ $# -lt 2 ] || profile=$2
    case "$profile" in
      setup) flags="-u MERQLOOM_C2_PRESENTATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes" ;;
      both) flags="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      presentation-only) flags="-u MERQLOOM_C2_SETUP_PROOF MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      none) flags="-u MERQLOOM_C2_SETUP_PROOF -u MERQLOOM_C2_PRESENTATION_PROOF" ;;
      publish) flags="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch backend apps/backend/.medusa/server env $flags NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000
    ready http://127.0.0.1:19000/health backend
    ready http://127.0.0.1:19000/app backend
    ;;
  halt-backend)
    halt backend
    ;;
  mark-presentation)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_presentation = enabled"
    ;;
  migrate-presentation) # expected: refused | applied
    if env MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-presentation.log 2>&1; then
      [ "$2" = applied ] || { echo "the presentation migration ran without the database marker"; exit 1; }
    else
      # The safe logger withholds error text. The cause is proven by difference: the table stays absent, and the
      # identical command succeeds once only the database marker is added (the runner's next steps).
      [ "$2" = refused ] || { tail -20 /tmp/migrate-presentation.log; exit 1; }
    fi
    ;;
  mark-publication)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_publication = enabled"
    ;;
  migrate-publication) # expected: refused | applied
    if env MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-publication.log 2>&1; then
      [ "$2" = applied ] || { echo "the publication migration ran without the database marker"; exit 1; }
    else
      # As for presentation: proven by difference (the tables stay absent; the same command succeeds once marked).
      [ "$2" = refused ] || { tail -20 /tmp/migrate-publication.log; exit 1; }
    fi
    ;;
  publication) # stage [stored snapshots expected]
    rows=; [ $# -lt 3 ] || rows=$3
    C2_PUB_STAGE=$2 C2_PUB_ROWS=$rows node --test --test-reporter=spec scripts/merchant-publication.test.mjs
    ;;
  presentation) # stage [stored drafts expected]
    rows=; [ $# -lt 3 ] || rows=$3
    C2_P_STAGE=$2 C2_P_ROWS=$rows node --test --test-reporter=spec scripts/merchant-presentation.test.mjs
    ;;
  start-proxy)
    halt proxy
    launch proxy /workspace env C2_I_ROLE=proxy node $suite
    ready http://127.0.0.1:19101/state proxy
    ;;
  start-storefront) # profile: on | setup-only | off | both-off | both | presentation-only | account-usd
    halt storefront
    case "$2" in
      on|setup-only) flag="-u MERQLOOM_C2_PRESENTATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes" ;;
      off|both-off) flag="-u MERQLOOM_C2_SETUP_PROOF -u MERQLOOM_C2_PRESENTATION_PROOF" ;;
      both) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      # P1: a distinct sentinel Admin origin, and none at all; merchant output must not change.
      both-admin-sentinel) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_MERCHANT_ADMIN_ORIGIN=https://operator-console.c2.example.test" ;;
      both-admin-unset) flag="-u MERQLOOM_MERCHANT_ADMIN_ORIGIN MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      presentation-only) flag="-u MERQLOOM_C2_SETUP_PROOF MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      account-usd)
        # Public retail parity: commercial disposable account mode with the scoped publishable key, no buyer issuer.
        key=$(publishable_key)
        flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$key" ;;
      # P1 browser block: the same disposable USD retail as account-usd, so retail reads the native Store API in the
      # PH USD region: a draft or withdrawn product is a confirmed 404, a published one renders its details.
      both-retail) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      # C2-PUB: all three proofs (publish), with disposable USD retail (publish-retail), and retail with publication off.
      publish) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes" ;;
      publish-retail) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      publish-off) flag="-u MERQLOOM_C2_PUBLICATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      both-retail-admin-unset) flag="-u MERQLOOM_MERCHANT_ADMIN_ORIGIN MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      *) echo "unknown storefront profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch storefront apps/storefront env $flag node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/sign-in storefront
    ;;
  product) # stage [label]
    label=; [ $# -lt 3 ] || label=$3
    C2_P1_STAGE=$2 C2_P1_LABEL=$label node --test --test-reporter=spec scripts/merchant-product-boundary.test.mjs
    ;;
  suite)
    stage=; [ $# -lt 2 ] || stage=$2
    C2_I_STAGE=$stage node --test --test-reporter=spec $suite
    ;;
  prep)
    C2_I_ROLE=prep C2_I_STEP=$2 node $suite
    ;;
  proxy-reset)
    node -e 'fetch("http://127.0.0.1:19101/reset", { method:"POST" }).then(r => { if (!r.ok) process.exit(1) })'
    ;;
  proxy)
    node -e 'fetch("http://127.0.0.1:19101/mode?name=" + process.argv[1], { method:"POST" }).then(r => r.json()).then(s => { if (s.mode !== process.argv[1]) process.exit(1) })' "$2"
    ;;
  reset)
    halt storefront; halt proxy; halt backend
    sql postgres "drop database mq_c2_setup with (force)"
    sql postgres "create database mq_c2_setup"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /tmp/c2-pub-kit.json /tmp/c2-integration-state.json /tmp/c2-integration-kit /tmp/c2-p1-state.json /tmp/c2-p1-catalog.json /tmp/c2-p1-surfaces-*.json
    install
    ;;
  logs)
    for name in backend storefront proxy; do [ -f /tmp/$name.log ] && { echo "== $name (last 25 lines)"; tail -25 /tmp/$name.log; }; done
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
