// C1-EDIT-1 · the supervised entry point for the one approved live browser run. Code only until Opus admits a run in writing.
// It checks everything it can before it touches the heavy lock or Docker: the admission token (given by its SHA-256, never on the
// command line), the runner pin against this checkout's HEAD, the approved commit pins, the browser image helper's blob, the deps
// image, and an output directory outside /tmp. Then it runs the live lifecycle with the real dependencies and writes a redacted report.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { admissionEnv, realDeps, runLive } from './c1-edit-browser-live.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')

// The approved pins for this run, from Opus's decision. A different pair is refused here, not only by the live module.
export const approved = {
  base: 'e8d170641e9e36ed7099fe9e4d3669895b31f54f',
  candidate: '5e7e3704ac7531780394409713ed8ab330e41848',
  helperPath: 'scripts/c1-edit-browser-image.mjs',
  helperBlob: 'b773e5a14ef0a36044ee1afba5b7dafb991f186c',
  bodyPath: 'scripts/c1-edit-browser.js',
  bodyBlob: 'e545997a76541557083f8d50a0271f0965695813',
  // Both must sit in one directory: the driver reads ./c1-edit-fixtures.mjs to copy it into the backend.
  driverFiles: [
    { path: 'scripts/c1-edit-fixture-driver.mjs', blob: '514f458fc661c66e9daf7f94dabcd4d19d0d4b9a' },
    { path: 'scripts/c1-edit-fixtures.mjs', blob: '658e1aa4646071d04200290fc05976d2f282d62b' },
  ],
  depsImage: 'merqloom-c1-matrix-deps:35f12660730a3139',
  admissionMiB: 3200,
}

export function parseArgs(argv) {
  const known = new Set(['run', 'namespace', 'base', 'candidate', 'runner-pin', 'skus', 'admission-sha256', 'out', 'stop-after'])
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]
    if (!key?.startsWith('--') || !known.has(key.slice(2))) throw new Error(`unknown argument ${key ?? '(missing)'}`)
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${key} needs a value`)
    args[key.slice(2)] = argv[i + 1]
  }
  return args
}

const sha256 = text => createHash('sha256').update(text).digest('hex')

// The redaction applied to every written report and printed summary: the admission token itself never appears in output.
export function redact(text, token) {
  return token ? String(text).split(token).join('[redacted]') : String(text)
}

// The output directory: explicit, or ~/.cache/merqloom-c1e/<run>. Never under /tmp, which this Docker host cannot mount.
export function outputDirFor({ out, run, home, tmp = os.tmpdir() }) {
  const dir = path.resolve(out ?? path.join(home, '.cache', 'merqloom-c1e', run))
  const forbidden = [path.resolve('/tmp'), path.resolve(tmp)]
  if (forbidden.some(root => dir === root || dir.startsWith(root + path.sep))) throw new Error(`the output directory must not be under /tmp (${dir})`)
  return dir
}

// Checks everything before any lock or container. Returns { error } or { input, outDir }. Pure apart from the injected io.
export function prepare({ argv, env, io }) {
  let args
  try { args = parseArgs(argv) } catch (error) { return { error: error.message } }
  const token = env[admissionEnv]
  if (!token) return { error: 'no admission token in the environment: the run needs a supervised admission' }
  if (!args['admission-sha256'] || sha256(token) !== args['admission-sha256']) {
    return { error: 'the admission token does not match the one issued for this run' }
  }
  const run = args.run
  if (!/^[0-9a-f]{16}$/.test(run ?? '')) return { error: '--run must be 16 lowercase hex characters' }
  const namespace = args.namespace ?? 'c1e-q'
  if (args.base !== approved.base || args.candidate !== approved.candidate) {
    return { error: `the pins are not the approved pair (base ${approved.base}, candidate ${approved.candidate})` }
  }
  // The only diagnostic stop: after the base's migrate-seed, whatever the result. It runs after every admission check above.
  if (args['stop-after'] !== undefined && args['stop-after'] !== 'base-migrate-seed') return { error: '--stop-after accepts only base-migrate-seed' }
  const skus = (args.skus ?? '').split(',').map(sku => sku.trim()).filter(Boolean)
  if (skus.length === 0) return { error: '--skus must list the required SKUs' }
  const head = io.headSha(repoRoot)
  if (!args['runner-pin'] || head !== args['runner-pin']) return { error: `the runner pin ${args['runner-pin'] ?? '(missing)'} is not this checkout's HEAD ${head}` }
  // The pin names HEAD only; a dirty checkout would run unreviewed code, so the tree must be clean as well.
  if (!io.cleanTree(repoRoot)) return { error: 'the checkout has uncommitted or untracked changes: the run needs a clean tree at its pinned HEAD' }
  let outDir
  try { outDir = outputDirFor({ out: args.out, run, home: io.home, tmp: io.tmp }) } catch (error) { return { error: error.message } }
  if (io.blobSha(approved.candidate, approved.helperPath) !== approved.helperBlob) {
    return { error: 'the browser image helper at the candidate is not the approved blob' }
  }
  if (io.blobSha(approved.candidate, approved.bodyPath) !== approved.bodyBlob) {
    return { error: 'the browser body at the candidate is not the approved blob' }
  }
  for (const file of approved.driverFiles) {
    if (io.blobSha(approved.candidate, file.path) !== file.blob) return { error: `the fixture driver file ${file.path} at the candidate is not the approved blob` }
  }
  if (!io.imageExists(approved.depsImage)) return { error: `the deps image ${approved.depsImage} is not available locally` }

  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const helperFile = path.join(outDir, 'helper', 'c1-edit-browser-image.mjs')
  mkdirSync(path.dirname(helperFile), { recursive: true, mode: 0o700 })
  writeFileSync(helperFile, io.showFile(approved.candidate, approved.helperPath), { mode: 0o600 })
  const reportHelper = { path: approved.helperPath, blob: approved.helperBlob, at: approved.candidate }
  const driverDir = path.join(outDir, 'driver')
  mkdirSync(driverDir, { recursive: true, mode: 0o700 })
  for (const file of approved.driverFiles) writeFileSync(path.join(driverDir, path.basename(file.path)), io.showFile(approved.candidate, file.path), { mode: 0o600 })
  const reportDriver = approved.driverFiles.map(file => ({ path: file.path, blob: file.blob, at: approved.candidate }))
  const browserImage = request => io.loadHelper(helperFile).then(helper => helper.ensureBrowserImage({ ...request, recordFile: path.join(outDir, 'browser-image.json') }))

  const deps = io.makeDeps({ env, outDir, repoRoot, browserImage })
  return {
    outDir,
    reportHelper,
    reportDriver,
    driverFile: path.join(driverDir, 'c1-edit-fixture-driver.mjs'),
    input: {
      namespace, run, base: approved.base, candidate: approved.candidate, admissionToken: token,
      images: { deps: approved.depsImage }, requiredSkus: skus,
      expectedPins: { base: approved.base, candidate: approved.candidate }, admissionMiB: approved.admissionMiB, stopAfter: args['stop-after'], deps,
    },
  }
}

// A tree is clean only when git status succeeded and printed nothing. A failed status is not clean.
export const isCleanStatus = result => result.status === 0 && result.stdout.trim() === ''

// Attaches the fixture driver for the live run. The live module calls deps.fixtures for the candidate only, so the base gets none.
export function attachDriver(input, driver) {
  input.deps.fixtures = exec => driver.createFixtureDriver({ exec })
  return input
}

// The real environment: git and docker through spawnSync, the helper loaded from the output directory, and the real dependencies.
export const realIo = () => ({
  home: os.homedir(),
  tmp: os.tmpdir(),
  headSha: root => spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim(),
  cleanTree: root => isCleanStatus(spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })),
  blobSha: (sha, file) => spawnSync('git', ['rev-parse', `${sha}:${file}`], { cwd: repoRoot, encoding: 'utf8' }).stdout.trim(),
  showFile: (sha, file) => spawnSync('git', ['show', `${sha}:${file}`], { cwd: repoRoot, encoding: 'utf8' }).stdout,
  imageExists: image => spawnSync('docker', ['image', 'inspect', image], { encoding: 'utf8' }).status === 0,
  loadHelper: file => import(pathToFileURL(file).href),
  makeDeps: opts => realDeps(opts),
  loadDriver: file => import(pathToFileURL(file).href),
})

export async function main(argv, env, io = realIo()) {
  const prepared = prepare({ argv, env, io })
  if (prepared.error) {
    process.stdout.write(JSON.stringify({ ok: false, refused: true, error: redact(prepared.error, env[admissionEnv]) }, null, 2) + '\n')
    return 2
  }
  const token = env[admissionEnv]
  attachDriver(prepared.input, await io.loadDriver(prepared.driverFile))
  const report = await runLive(prepared.input)
  report.helper = prepared.reportHelper
  report.driver = prepared.reportDriver
  const text = redact(JSON.stringify(report, null, 2), token) + '\n'
  writeFileSync(path.join(prepared.outDir, 'report.json'), text, { mode: 0o600 })
  process.stdout.write(text)
  return report.ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).then(code => { process.exitCode = code }, error => {
    process.stdout.write(JSON.stringify({ ok: false, error: error.message }) + '\n')
    process.exitCode = 1
  })
}
