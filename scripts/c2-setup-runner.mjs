#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed`, { cause:result.error })
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const label = 'merqloom.c2-setup=' + randomBytes(8).toString('hex')
const namespace = 'c2s1-sol-' + label.split('=')[1]
const network = namespace + '-net'
const postgres = namespace + '-pg'
const worker = namespace + '-worker'
const lock = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs/c2-heavy.lock')

async function main() {
  if (process.argv.length !== 2) throw new Error('This runner accepts no external target or arguments')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  mkdirSync(lock)
  let scratch
  let child
  let interrupted = false
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), namespace + '\n')
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c2-'))
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
      'apps/backend/package.json', 'apps/storefront/package.json']
    const image = namespace + ':dependencies'
    const archive = args => run('git', ['archive', 'HEAD', ...args], { encoding:'buffer', maxBuffer:128 * 1024 ** 2 })
    docker(['build', '--target', 'dependencies', '--label', label, '-t', image, '-'],
      { input:archive(manifests), timeout:600_000, stdio:['pipe', 'inherit', 'inherit'] })
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:`postgres://postgres:${password}@postgres:5432/mq_c2_setup?sslmode=disable`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      MEDUSA_DISABLE_TELEMETRY:'true',
      MERQLOOM_LOOPBACK_HTTP:'true',
      C2_SETUP_ORIGIN:'http://127.0.0.1:9000',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1',
      ADMIN_CORS:'http://127.0.0.1',
      AUTH_CORS:'http://127.0.0.1',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', postgres, '--network-alias', 'postgres', '--memory', '512m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_c2_setup', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '3500m', '--env-file', envFile, '--entrypoint', 'sleep', image, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive([]) })
    await new Promise((resolve, reject) => {
      child = spawn('docker', ['exec', '-i', worker, 'bash', '-s'], { cwd, stdio:['pipe', 'inherit', 'inherit'] })
      const timer = setTimeout(stop, 1_800_000)
      child.once('error', reject)
      child.once('close', code => {
        clearTimeout(timer)
        if (code === 0 && !interrupted) resolve()
        else reject(new Error('Isolated proof failed or was interrupted'))
      })
      child.stdin.end(proof)
    })
  } finally {
    try {
      const containers = docker(['ps', '-aq', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (containers.length) docker(['rm', '-fv', ...containers])
      const networks = docker(['network', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (networks.length) docker(['network', 'rm', ...networks])
      const images = docker(['image', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (images.length) docker(['image', 'rm', ...new Set(images)])
      if (docker(['ps', '-aq', '--filter', 'label=' + label])) throw new Error('Proof containers remain')
      console.log('Disposable worker termination and cleanup verified.')
    } finally {
      if (scratch) rmSync(scratch, { recursive:true, force:true })
      rmSync(join(lock, 'owner'), { force:true })
      rmdirSync(lock)
    }
  }
}

const proof = `
set -euo pipefail
cd /workspace
node scripts/container/wait-dependencies.cjs
node scripts/container/bootstrap-preflight.cjs
pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
node scripts/container/bootstrap-preflight.cjs verify
pnpm --dir apps/backend lint
pnpm --dir apps/backend typecheck
NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/backend build
grep -q '^  logger: safeLogger,$' apps/backend/medusa-config.ts
sed -i '/^  logger: safeLogger,$/a\\  admin: { disable: true },' apps/backend/medusa-config.ts
backend=
stop_backend() {
  if [ -n "$backend" ]; then kill "$backend"; wait "$backend" || true; backend=; fi
}
trap stop_backend EXIT
start_backend() {
  (cd apps/backend && exec node node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 9000) >/tmp/backend.log 2>&1 &
  backend=$!
  node --input-type=module -e '
    for (let i = 0; i < 120; i++) {
      if (await fetch("http://127.0.0.1:9000/health").then(r => r.ok, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' || { tail -20 /tmp/backend.log; exit 1; }
}
mark() {
  node -e '
    const { Client } = require("./apps/storefront/node_modules/pg");
    (async () => {
      const db = new Client({ connectionString:process.env.DATABASE_URL });
      await db.connect();
      try { await db.query("alter database mq_c2_setup set merqloom.c2_setup = enabled"); }
      finally { await db.end(); }
    })().catch(() => process.exit(1))
  '
}
start_backend
C2_SETUP_PROBE=closed node --test scripts/merchant-setup-view.test.mjs
stop_backend
export MERQLOOM_C2_SETUP_PROOF=yes
PGOPTIONS='-c merqloom.c2_setup=enabled' start_backend
C2_SETUP_PROBE=closed node --test scripts/merchant-setup-view.test.mjs
stop_backend
mark
start_backend
C2_SETUP_TEST=yes node --test scripts/merchant-setup-view.test.mjs
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
