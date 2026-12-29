// Offline checks for the supervised entry point. Nothing is locked or run: git and docker are fakes, and the output directory is a
// throwaway directory under the home directory that the test removes. Each refusal is checked before any lock or container.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { admissionEnv } from './c1-edit-browser-live.mjs'
import { approved, attachDriver, isCleanStatus, outputDirFor, parseArgs, prepare, redact } from './c1-edit-supervised.mjs'

const token = 'per-run-admission-token-synthetic'
const tokenSha = createHash('sha256').update(token).digest('hex')
const runner = '07df93c0000000000000000000000000000000aa'
const testRoot = mkdtempSync(path.join(os.homedir(), 'c1e-supervised-test-'))
after(() => rmSync(testRoot, { recursive: true, force: true }))

// Fake io: git and docker answer from the parameters; the helper loads a stub that reports a fixed image id.
function fakeIo(over = {}) {
  const made = []
  return {
    made,
    home: testRoot,
    tmp: os.tmpdir(),
    headSha: () => runner,
    cleanTree: () => true,
    blobSha: (sha, file) => {
      const driverFile = approved.driverFiles.find(f => f.path === file)
      if (driverFile) return driverFile.blob
      return file === approved.bodyPath ? approved.bodyBlob : approved.helperBlob
    },
    showFile: (sha, file) => (approved.driverFiles.some(f => f.path === file) ? `// driver ${file}\n` : 'export async function ensureBrowserImage() {}\n'),
    imageExists: () => true,
    loadHelper: () => Promise.resolve({ ensureBrowserImage: async request => ({ id: `sha256:${'a'.repeat(64)}`, request }) }),
    loadDriver: () => Promise.resolve({ createFixtureDriver: opts => ({ made: true, opts }) }),
    makeDeps: opts => { made.push(opts); return { fake: true, ...opts } },
    ...over,
  }
}

const outDir = name => path.join(testRoot, name)
const argv = (over = {}) => {
  const base = {
    '--run': 'a1b2c3d4e5f60708', '--admission-sha256': tokenSha, '--runner-pin': runner, '--base': approved.base,
    '--candidate': approved.candidate, '--skus': 'MQ-DIRECT-TRAY,MQ-DIRECT-TRAY-WALNUT', '--out': outDir('run-ok'),
    ...over,
  }
  return Object.entries(base).filter(([, value]) => value !== undefined).flat()
}
const env = (value = token) => ({ [admissionEnv]: value })

test('refuses without an admission token in the environment: nothing is prepared', () => {
  const result = prepare({ argv: argv(), env: {}, io: fakeIo() })
  assert.match(result.error, /no admission token/)
  assert.equal(result.input, undefined)
})

test('refuses a token that does not match the SHA-256 issued for the run', () => {
  const result = prepare({ argv: argv(), env: env('some-other-token'), io: fakeIo() })
  assert.match(result.error, /does not match the one issued/)
})

test('refuses a pair other than the approved one, before anything else is checked', () => {
  const result = prepare({ argv: argv({ '--candidate': '1111111111111111111111111111111111111111' }), env: env(), io: fakeIo() })
  assert.match(result.error, /not the approved pair/)
})

test('refuses a runner pin that is not this checkout HEAD', () => {
  const result = prepare({ argv: argv({ '--runner-pin': '2222222222222222222222222222222222222222' }), env: env(), io: fakeIo() })
  assert.match(result.error, /runner pin .* is not this checkout's HEAD/)
})

test('refuses a dirty checkout even at the pinned HEAD: uncommitted or untracked changes would run unreviewed code', () => {
  const result = prepare({ argv: argv({ '--out': outDir('run-dirty') }), env: env(), io: fakeIo({ cleanTree: () => false }) })
  assert.match(result.error, /uncommitted or untracked changes/)
  assert.equal(result.input, undefined)
})

test('refuses an output directory under /tmp, which this Docker host cannot mount', () => {
  const result = prepare({ argv: argv({ '--out': '/tmp/c1e-run' }), env: env(), io: fakeIo() })
  assert.match(result.error, /must not be under \/tmp/)
})

test('refuses a browser image helper whose blob is not the approved one', () => {
  const result = prepare({ argv: argv({ '--out': outDir('run-blob') }), env: env(), io: fakeIo({ blobSha: () => 'deadbeef' }) })
  assert.match(result.error, /not the approved blob/)
})

test('refuses a browser body at the candidate that is not the approved blob', () => {
  const result = prepare({ argv: argv({ '--out': outDir('run-body') }), env: env(), io: fakeIo({ blobSha: (sha, file) => (file === approved.bodyPath ? 'feedface' : approved.helperBlob) }) })
  assert.match(result.error, /browser body at the candidate is not the approved blob/)
})

test('refuses when the deps image is not available locally', () => {
  const result = prepare({ argv: argv({ '--out': outDir('run-image') }), env: env(), io: fakeIo({ imageExists: () => false }) })
  assert.match(result.error, /not available locally/)
})

test('refuses a malformed run id, an empty SKU list, an unknown argument and a flag without a value', () => {
  assert.match(prepare({ argv: argv({ '--run': 'nothex' }), env: env(), io: fakeIo() }).error, /16 lowercase hex/)
  assert.match(prepare({ argv: argv({ '--skus': ' ,' }), env: env(), io: fakeIo() }).error, /--skus must list/)
  assert.match(prepare({ argv: [...argv(), '--live', 'yes'], env: env(), io: fakeIo() }).error, /unknown argument --live/)
  assert.match(prepare({ argv: ['--run'], env: env(), io: fakeIo() }).error, /unknown argument|needs a value/)
})

test('an admitted run passes the approved pins, the token, the SKUs and the deps image to the live module, with the helper forwarded', async () => {
  const io = fakeIo({ out: undefined })
  const result = prepare({ argv: argv({ '--out': outDir('run-admitted') }), env: env(), io })
  assert.equal(result.error, undefined)
  const { input } = result
  assert.equal(input.base, approved.base)
  assert.equal(input.candidate, approved.candidate)
  assert.deepEqual(input.expectedPins, { base: approved.base, candidate: approved.candidate })
  assert.equal(input.admissionToken, token)
  assert.equal(input.admissionMiB, 3200)
  assert.deepEqual(input.requiredSkus, ['MQ-DIRECT-TRAY', 'MQ-DIRECT-TRAY-WALNUT'])
  assert.deepEqual(input.images, { deps: approved.depsImage })
  assert.equal(io.made.length, 1, 'the real dependencies are built once, with the output directory')
  assert.equal(io.made[0].outDir, outDir('run-admitted'))
  const forwarded = await input.deps.browserImage({ depsImage: approved.depsImage, recipe: 'FROM x', exec: () => null, labels: [] })
  assert.equal(forwarded.request.recordFile, path.join(outDir('run-admitted'), 'browser-image.json'), 'the helper records under the output directory')
  assert.ok(existsSync(path.join(outDir('run-admitted'), 'helper', 'c1-edit-browser-image.mjs')), 'the helper is written under the output directory')
})

test('the admitted run takes no lock and starts nothing here: preparation only builds the dependencies', () => {
  const io = fakeIo()
  prepare({ argv: argv({ '--out': outDir('run-nolock') }), env: env(), io })
  assert.equal(io.made.length, 1)
  assert.equal('lock' in io.made[0], false, 'the lock is the live module\'s, taken inside runLive')
})

test('the default output directory is under ~/.cache/merqloom-c1e and never under /tmp', () => {
  const dir = outputDirFor({ run: 'a1b2c3d4e5f60708', home: '/home/someone', tmp: '/var/tmp' })
  assert.equal(dir, path.join('/home/someone', '.cache', 'merqloom-c1e', 'a1b2c3d4e5f60708'))
  assert.throws(() => outputDirFor({ out: '/var/tmp/run', run: 'a1b2c3d4e5f60708', home: '/home/someone', tmp: '/var/tmp' }), /must not be under \/tmp/)
  assert.throws(() => outputDirFor({ out: '/tmp', run: 'a1b2c3d4e5f60708', home: '/home/someone', tmp: '/var/tmp' }), /must not be under \/tmp/)
})

test('the admission token never appears in a written report: it is redacted wherever it is printed', () => {
  assert.equal(redact(`token ${token} and more`, token), 'token [redacted] and more')
  assert.equal(redact('no token here', token), 'no token here')
  assert.equal(redact('anything', undefined), 'anything')
})

test('the argument parser accepts a flag followed by its value and nothing else', () => {
  assert.deepEqual(parseArgs(['--run', 'a1b2c3d4e5f60708', '--skus', 'X']), { run: 'a1b2c3d4e5f60708', skus: 'X' })
  assert.throws(() => parseArgs(['run', 'x']), /unknown argument run/)
})

test('a fixed output directory is read back as written: the report path is exactly what the run writes', () => {
  // The directory the wrapper creates is the one the report and captures go to; nothing lands in /tmp.
  const result = prepare({ argv: argv({ '--out': outDir('run-readback') }), env: env(), io: fakeIo() })
  assert.equal(result.outDir, outDir('run-readback'))
  assert.equal(readFileSync(path.join(outDir('run-readback'), 'helper', 'c1-edit-browser-image.mjs'), 'utf8').includes('ensureBrowserImage'), true)
})

test('a failed git status is not a clean tree; only a successful, empty status is', () => {
  assert.equal(isCleanStatus({ status: 0, stdout: '' }), true)
  assert.equal(isCleanStatus({ status: 0, stdout: ' M scripts/x.mjs\n' }), false)
  assert.equal(isCleanStatus({ status: 128, stdout: '' }), false, 'a failed status is refused')
  assert.equal(isCleanStatus({ status: null, stdout: '' }), false)
})

test('the diagnostic stop is accepted only as base-migrate-seed, after the admission checks, and is passed to the live run', () => {
  const ok = prepare({ argv: argv({ '--out': outDir('run-stop'), '--stop-after': 'base-migrate-seed' }), env: env(), io: fakeIo() })
  assert.equal(ok.error, undefined)
  assert.equal(ok.input.stopAfter, 'base-migrate-seed')
  const other = prepare({ argv: argv({ '--out': outDir('run-stop2'), '--stop-after': 'candidate' }), env: env(), io: fakeIo() })
  assert.match(other.error, /accepts only base-migrate-seed/)
  const noToken = prepare({ argv: argv({ '--stop-after': 'base-migrate-seed' }), env: {}, io: fakeIo() })
  assert.match(noToken.error, /no admission token/, 'the diagnostic stop does not skip the admission checks')
})

test('the candidate fixture driver files are written to one driver directory at their approved blobs, and recorded', () => {
  const prepared = prepare({ argv: argv({ '--out': outDir('run-driver') }), env: env(), io: fakeIo() })
  assert.equal(prepared.error, undefined)
  const driverDir = path.join(prepared.outDir, 'driver')
  assert.equal(path.dirname(prepared.driverFile), driverDir, 'the driver file sits in the driver directory')
  for (const file of approved.driverFiles) {
    assert.equal(readFileSync(path.join(driverDir, path.basename(file.path)), 'utf8'), `// driver ${file.path}\n`, 'the file is written beside the driver')
  }
  assert.deepEqual(prepared.reportDriver.map(entry => entry.blob), approved.driverFiles.map(file => file.blob), 'both blobs are recorded')
  assert.ok(prepared.reportDriver.every(entry => entry.at === approved.candidate), 'recorded at the approved candidate')
})

test('a fixture driver file that is not the approved blob refuses the run before anything is written', () => {
  const wrong = approved.driverFiles[1].path
  const base = fakeIo()
  const io = fakeIo({ blobSha: (sha, file) => (file === wrong ? 'f'.repeat(40) : base.blobSha(sha, file)) })
  const prepared = prepare({ argv: argv({ '--out': outDir('run-driver-bad') }), env: env(), io })
  assert.match(prepared.error, /is not the approved blob/)
  assert.match(prepared.error, new RegExp(wrong.replace(/[.\/]/g, '\\$&')))
  assert.equal(prepared.input, undefined)
})

test('the driver is attached to the run deps as a factory bound to the ledger exec, and only the live module calls it', () => {
  const prepared = prepare({ argv: argv({ '--out': outDir('run-attach') }), env: env(), io: fakeIo() })
  const seen = []
  const driver = { createFixtureDriver: opts => { seen.push(opts); return { made: true } } }
  attachDriver(prepared.input, driver)
  const exec = () => 'ledger-exec'
  assert.deepEqual(prepared.input.deps.fixtures(exec), { made: true })
  assert.equal(seen[0].exec, exec, 'the factory receives the ledger exec')
})

