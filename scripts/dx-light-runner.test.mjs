// DX-LIGHT runner, offline checks only: options, pins, the spec contract, the guard and lock, caps and the resource safety of
// the source. Nothing here starts Docker, a browser or a service.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CAPS, GUARD, HEAPS, PHASES, SIDES, SPEC, acquireLock, environment, guardPasses, loadSpec, names, options, phaseResult,
  phaseScript, planText, totalCap, workerScript } from './dx-light-runner.mjs'

const source = fs.readFileSync(new URL('./dx-light-runner.mjs', import.meta.url), 'utf8')
const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40)
const base = ['--plan', '--baseline', a, '--candidate', b, '--spec', c]

test('options: exact commit pins, one mode, known phases and sides, a bounded deadline', () => {
  const o = options(base)
  assert.equal(o.mode, 'plan')
  assert.deepEqual([o.baseline, o.candidate, o.spec], [a, b, c])
  assert.deepEqual(o.phases, PHASES)
  assert.deepEqual(o.sides, ['before', 'after'])
  assert.equal(options(['--run', ...base.slice(1)]).mode, 'run')
  assert.deepEqual(options([...base, '--sides', 'after,before']).sides, ['before', 'after'], 'the baseline always runs first')
  assert.deepEqual(options([...base, '--phases', 'guest,conflict']).phases, ['guest', 'conflict'])
  for (const bad of [
    [], base.slice(1), ['--plan', '--run', ...base.slice(1)],
    ['--plan', '--baseline', 'main', '--candidate', b, '--spec', c],
    ['--plan', '--baseline', a.slice(1), '--candidate', b, '--spec', c],
    ['--plan', '--baseline', a, '--candidate', b],
    [...base, '--phases', 'guest,guest'], [...base, '--phases', 'checkout'], [...base, '--sides', 'during'],
    [...base, '--timeout', '60'], [...base, '--timeout', '9000'], [...base, '--timeout', 'soon'], [...base, '--extra'], [...base, '--spec'],
  ]) assert.throws(() => options(bad), undefined, bad.join(' '))
})

test('spec contract: one DX-A-style async page function, read from its own pinned file, separate from the passive gallery', () => {
  assert.equal(SPEC, 'scripts/dx-light-browser.js')
  assert.equal(loadSpec('// note\nasync page => {\n  return 1\n}\n'), 'async page => {\n  return 1\n}')
  for (const bad of ['module.exports = 1', 'page => {}', "'use strict'\nasync page => {}\nrun()", '']) assert.throws(() => loadSpec(bad), undefined, bad)
})

test('phase file: globalThis.DXL carries phase, side, before, ref, the disposable store and a per-side output folder', () => {
  const text = phaseScript('async page => { return globalThis.DXL }', { phase:'guest', side:'before', ref:a })
  const context = JSON.parse(/globalThis\.DXL = (\{.*\})\n/.exec(text)[1])
  assert.deepEqual(context, { phase:'guest', side:'before', before:true, ref:a, store:'http://127.0.0.1:8000', out:'/work/out/before' })
  assert.equal(JSON.parse(/globalThis\.DXL = (\{.*\})\n/.exec(phaseScript('async page => {}', { phase:'conflict', side:'after', ref:b }))[1]).before, false)
  for (const bad of [{ phase:'x', side:'after', ref:b }, { phase:'guest', side:'x', ref:b }, { phase:'guest', side:'after', ref:'HEAD' }]) {
    assert.throws(() => phaseScript('async page => {}', bad))
  }
})

test('the guard is unchanged from C1-EDIT: host 2 GiB, guest 5 GiB, PSI under 5, no swap-out, two samples a minute apart', () => {
  assert.deepEqual(GUARD, { hostGiB:2, guestGiB:5, psi:5, swaps:0, gapMs:55_000 })
  const ok = { host:3, guest:5.6, psi:0.2, swaps:0 }
  assert.equal(guardPasses(ok), true)
  // The last measured guest with the preview storefront running: refused.
  assert.equal(guardPasses({ ...ok, guest:4.43 }), false)
  for (const bad of [{ host:1.9 }, { guest:4.99 }, { psi:5 }, { swaps:1 }, { guest:Number.NaN }, { psi:Number.NaN }]) assert.equal(guardPasses({ ...ok, ...bad }), false)
  assert.match(source, /await sample\(\)[\s\S]*guardPasses\(first\)[\s\S]*await sleep\(GUARD\.gapMs\)[\s\S]*guardPasses\(second\)/)
  // The guard runs before the network and any service.
  assert.ok(source.indexOf('guardPasses(second)') < source.indexOf("'network', 'create'"))
})

test('caps: fixed per container and below the 5 GiB guard; build heaps fit inside the worker cap', () => {
  assert.deepEqual(CAPS, { postgres:512, redis:128, worker:3584, probe:64 })
  assert.equal(totalCap(), 4224)
  assert.ok(totalCap() < GUARD.guestGiB * 1024)
  assert.ok(Math.max(HEAPS.backendBuild, HEAPS.storefrontBuild) + 512 <= CAPS.worker)
  for (const name of ['postgres', 'redis', 'worker', 'probe']) assert.ok(source.includes(`...memoryArgs('${name}')`), name + ' is started with its cap')
  assert.ok(workerScript.includes(`max-old-space-size=${HEAPS.backendBuild} pnpm --dir apps/backend build`))
  assert.ok(workerScript.includes(`max-old-space-size=${HEAPS.storefrontBuild} pnpm --dir apps/storefront build`))
  assert.doesNotMatch(workerScript, /\$\{/, 'no unexpanded placeholder reaches bash')
})

test('the heavy lock: exclusive, refused while held (by a file or a DX-A directory), removed only by its owner', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dxl-lock-'))
  try {
    const lock = path.join(dir, 'c5-heavy.lock')
    const release = acquireLock(lock, 'test')
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, process.pid)
    assert.throws(() => acquireLock(lock, 'second'), /lock is held/)
    release()
    assert.equal(fs.existsSync(lock), false)
    fs.mkdirSync(lock)
    assert.throws(() => acquireLock(lock, 'beside DX-A'), /lock is held/)
    fs.rmdirSync(lock)
    fs.writeFileSync(lock, JSON.stringify({ pid:process.pid + 1 }))
    const other = acquireLock.bind(null, lock, 'x')
    assert.throws(other, /lock is held/)
    fs.unlinkSync(lock)
    const mine = acquireLock(lock, 'mine')
    fs.writeFileSync(lock, JSON.stringify({ pid:process.pid + 1 }))
    mine()
    assert.equal(fs.existsSync(lock), true, 'a lock that is no longer ours is left alone')
  } finally { fs.rmSync(dir, { recursive:true, force:true }) }
  assert.match(source, /finally \{[\s\S]*release\(\)\n  \}\n\}/, 'released last, on every exit')
})

test('resources: run-labelled names, one internal network, no published port, nothing of the preview or another project', () => {
  const n = names('0123456789ab')
  assert.equal(n.label, 'merqloom.dxl=0123456789ab')
  for (const side of SIDES) for (const name of Object.values(n[side])) assert.match(name, new RegExp(`^dxl-0123456789ab-${side}-`))
  assert.throws(() => names('HEAD'))
  assert.match(source, /'network', 'create', '--internal', '--label', n\.label/)
  assert.doesNotMatch(source, /'(-p|--publish|--publish-all|-P)'|--network', 'host'|--privileged|-v'|'--volume'|'--mount'/)
  assert.doesNotMatch(source, /merqloom-dev-|docker', \['(stop|pause|kill|restart)|'(stop|pause|restart)', /)
  // Every container this run starts carries its label, and cleanup lists by that label only.
  const runs = [...source.matchAll(/docker\(\['run', ([^\]]*)/g)].map(match => match[1])
  assert.ok(runs.length >= 3 && runs.every(args => args.includes('...common')))
  assert.match(source, /'--filter', 'label=' \+ n\.label/)
  assert.match(source, /Disposable resources remain for/)
})

test('isolation: each side has fresh secrets, database, cache and worker; both are built from exact commits by git archive', () => {
  const one = environment(), two = environment()
  for (const key of ['POSTGRES_PASSWORD', 'C6_BINDING_SECRET', 'AUTH0_SECRET', 'JWT_SECRET', 'COOKIE_SECRET', 'MERQLOOM_CHECKOUT_SECRET']) {
    assert.notEqual(one[key], two[key], key)
  }
  assert.match(source, /for \(const side of o\.sides\) \{[\s\S]*environment\(\)[\s\S]*c\.postgres[\s\S]*c\.redis[\s\S]*c\.worker[\s\S]*archive\(ref, \[\]\)[\s\S]*removeSide\(side\)/)
  assert.match(source, /'--tmpfs', '\/var\/lib\/postgresql\/data'/)
  assert.match(source, /mode:0o600/)
  assert.doesNotMatch(source, /'checkout'|'switch'|'reset'|'worktree'/, 'no checkout is read or changed')
  assert.match(source, /git\('rev-parse', '--verify', o\[name\] \+ '\^\{commit\}'\) !== o\[name\]/)
  assert.match(source, /differs between the sides/)
})

test('worker: synthetic issuer and simulation checkout only, loopback store, no real provider address', () => {
  assert.match(workerScript, /MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes/)
  assert.match(workerScript, /AUTH0_DOMAIN=buyer\.example\.test AUTH0_CLIENT_ID=synthetic-client/)
  assert.match(workerScript, /next start -H 127\.0\.0\.1 -p 8000/)
  assert.doesNotMatch(workerScript, /auth0\.com|stripe|paypal|https:\/\/(?!buyer\.example\.test)/i)
  assert.match(workerScript, /\*\) echo "unknown step \$1"; exit 2 ;;/)
})

test('the plan names every pin, cap, guard figure and the lock', () => {
  const text = planText(options(base), { specBlob:'d'.repeat(40), runner:'e'.repeat(40), runnerBlob:'f'.repeat(40) })
  for (const part of [a, b, c, 'd'.repeat(40), 'e'.repeat(40), 'f'.repeat(40), 'total 4224', 'guest >= 5 GiB', 'c5-heavy.lock', 'nothing started', 'record only']) {
    assert.ok(text.includes(part), part)
  }
  assert.match(source, /if \(o\.mode === 'plan'\) return\n/)
  assert.ok(source.indexOf("if (o.mode === 'plan') return") < source.indexOf('acquireLock(path.join'), '--plan returns before the lock')
})

test('addendum G: swap equals each memory cap, and each side reports its peaks and any OOM kill before removal', async () => {
  const { memoryArgs, readMemory } = await import('./dx-light-runner.mjs')
  for (const name of ['postgres', 'redis', 'worker', 'probe']) assert.deepEqual(memoryArgs(name), ['--memory', CAPS[name] + 'm', '--memory-swap', CAPS[name] + 'm'])
  assert.throws(() => memoryArgs('other'))
  assert.doesNotMatch(source, /'--memory', CAPS\.\w+ \+ 'm'(?!, '--memory-swap')/, 'no container without its swap cap')
  for (const name of ['c.postgres', 'c.redis', 'c.worker']) assert.ok(source.includes(`...memoryArgs('${name.slice(2)}')`), name)
  const calls = []
  const fake = (args) => {
    calls.push(args)
    if (args[0] === 'inspect') return { status:0, stdout:args.at(-1).endsWith('-pg') ? 'true\n' : 'false\n' }
    return { status:0, stdout:args.at(-1) === '/sys/fs/cgroup/memory.peak' ? String(300 * 1048576) + '\n' : '' }
  }
  const report = readMemory({ postgres:'x-pg', redis:'x-redis', worker:'x-worker' }, fake)
  assert.deepEqual(report.map(item => [item.name, item.peakMiB, item.oom]), [['postgres', 300, true], ['redis', 300, false], ['worker', 300, false]])
  const unknown = readMemory({ postgres:'x-pg', redis:'x-redis', worker:'x-worker' }, () => ({ status:1, stdout:'' }))
  assert.ok(unknown.every(item => item.peakMiB === null && item.oom === null), 'an unreadable value is reported unknown, never as zero')
  // Read on every side, after success or failure, before the side's containers are removed; an OOM kill fails the run.
  assert.match(source, /\} finally \{\n\s*const kept = collectShots[\s\S]*?const memory = readMemory\(c\)[\s\S]*oom killed[\s\S]*removeSide\(side\)/)
})

test('run 74989d54b345: a failed side still keeps its screenshots, marked incomplete, and the first failure stays the reported one', async () => {
  const { collectShots } = await import('./dx-light-runner.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dxl-shots-'))
  try {
    const calls = []
    const ok = args => { calls.push(args); return { status:0 } }
    const done = collectShots({ worker:'w-after', dest:dir, side:'after', failure:null, exec:ok })
    assert.deepEqual(done, { dir:path.join(dir, 'after'), copied:true, complete:true })
    assert.deepEqual(calls[0], ['cp', 'w-after:/work/out/.', path.join(dir, 'after')])
    assert.equal(fs.existsSync(path.join(dir, 'after', 'INCOMPLETE.txt')), false)

    const failure = { stage:'phase favorites', message:"strict mode violation: locator('p[role=status]') resolved to 2 elements\n  at line 2" }
    const partial = collectShots({ worker:'w-after', dest:dir, side:'after-retry', failure, exec:ok })
    assert.equal(partial.dir, path.join(dir, 'after-retry-incomplete'))
    assert.equal(partial.complete, false)
    const note = fs.readFileSync(path.join(partial.dir, 'INCOMPLETE.txt'), 'utf8')
    assert.match(note, /^INCOMPLETE: after-retry stopped at phase favorites\./)
    assert.match(note, /strict mode violation/)
    assert.doesNotMatch(note, /at line 2/, 'the first line of the reason only')
    assert.match(note, /only the screenshots taken before the stop/)

    // A failed or throwing copy never throws, and the marker is still written.
    const refused = collectShots({ worker:'w', dest:dir, side:'before', failure, exec:() => ({ status:1 }) })
    assert.equal(refused.copied, false)
    assert.ok(fs.existsSync(path.join(dir, 'before-incomplete', 'INCOMPLETE.txt')))
    assert.doesNotThrow(() => collectShots({ worker:'w', dest:dir, side:'zoom', failure, exec:() => { throw new Error('docker gone') } }))
    assert.doesNotThrow(() => collectShots({ worker:'w', dest:path.join(dir, 'missing', 'deeper'), side:'after', failure, exec:ok }))
  } finally { fs.rmSync(dir, { recursive:true, force:true }) }
  // In the side loop: the failure is recorded and rethrown unchanged, and the copy runs in finally, before the memory read and removal.
  assert.match(source, /\} catch \(error\) \{\n\s*failure = \{ stage, message:String\(error\?\.message \?\? error\) \}\n\s*throw error\n\s*\} finally \{\n\s*const kept = collectShots\(\{ worker:c\.worker, dest:shots, side, failure \}\)[\s\S]*readMemory\(c\)[\s\S]*removeSide\(side\)/)
  assert.doesNotMatch(source, /fs\.mkdirSync\(path\.join\(shots, side\)\)/, 'no copy only on success')
  for (const stage of ["stage = 'build'", "stage = 'stack'", "stage = 'storefront'", "stage = 'open'", 'stage = `phase ${phase}`']) assert.ok(source.includes(stage), stage)
})

// Run a8d5fed5c057: the candidate's no-JS phase answered findings ["no-js: no quick add form renders for this catalog"] and the
// runner went on, because it read only the "### Result" and "### Error" markers.
const cliOutput = (result, tail = '### Ran Playwright code\n```js\nawait page.evaluate()\n```\n') =>
  '### Result\n' + (typeof result === 'string' ? result : JSON.stringify(result)) + '\n' + tail

test('addendum I: a phase passes only on its own parsed Result; the candidate needs no findings, the baseline records them', () => {
  const after = { phase:'no-js', side:'after' }, before = { phase:'no-js', side:'before' }
  assert.deepEqual(phaseResult(cliOutput({ phase:'no-js', side:'after', findings:[], seen:{} }), after), { ok:true, findings:[], seen:{} })
  // The a8d5fed5c057 output, verbatim: refused on the candidate, recorded on the baseline.
  const soft = cliOutput({ phase:'no-js', side:'after', findings:['no-js: no quick add form renders for this catalog'], seen:{} })
  assert.equal(phaseResult(soft, after).ok, false)
  assert.match(phaseResult(soft, after).reason, /no quick add form/)
  const observed = phaseResult(cliOutput({ phase:'no-js', side:'before', findings:['no product cards'], seen:{} }), before)
  assert.deepEqual([observed.ok, observed.findings], [true, ['no product cards']])
  // Seen notes (an unexercised state) stay data, not a failure.
  assert.equal(phaseResult(cliOutput({ phase:'conflict', side:'after', findings:[], seen:{ denied:'not driven' } }), { phase:'conflict', side:'after' }).ok, true)
  for (const [output, why] of [
    ['', 'empty'],
    ['### Error\npage.waitForURL: Timeout 10000ms exceeded.', 'CLI error without a result'],
    [cliOutput({ phase:'no-js', side:'after', findings:[] }, '### Error\nboom\n'), 'a result followed by a CLI error'],
    [cliOutput('ok'), 'not JSON'],
    [cliOutput('{"phase":"no-js","side":"after","findings":[]'), 'truncated JSON'],
    [cliOutput('[]'), 'not an object'],
    [cliOutput({ phase:'guest', side:'after', findings:[] }), 'another phase'],
    [cliOutput({ phase:'no-js', side:'before', findings:[] }), 'another side'],
    [cliOutput({ phase:'no-js', side:'after' }), 'findings missing'],
    [cliOutput({ phase:'no-js', side:'after', findings:'none' }), 'findings not an array'],
    [cliOutput({ phase:'no-js', side:'after', findings:[{}] }), 'a finding that is not text'],
    [cliOutput({ phase:'no-js', side:'after', findings:[] }) + cliOutput({ phase:'no-js', side:'after', findings:[] }), 'two results'],
  ]) {
    assert.equal(phaseResult(output, after).ok, false, why)
    assert.equal(typeof phaseResult(output, after).reason, 'string', why)
  }
  // Malformed output fails the baseline too: only well-formed findings are observations.
  assert.equal(phaseResult(cliOutput('ok'), before).ok, false)
  // The side loop uses the parsed result, stops on the reason, and writes baseline observations to the log.
  assert.doesNotMatch(source, /phasePassed/)
  assert.match(source, /const result = phaseResult\(await cli\('run-code', '--filename=phase\.js'\), \{ phase, side \}\)\n\s*if \(!result\.ok\) throw new Error\(`\$\{side\} phase \$\{phase\} failed: \$\{result\.reason\}`\)/)
  assert.match(source, /observations/)
})

test('addendum I: both sides seed the existing UX-003 catalog after migration and the store exports, before the backend starts', () => {
  const script = workerScript
  const stack = script.slice(script.indexOf('  stack)'), script.indexOf('  storefront)'))
  const at = text => { const i = stack.indexOf(text); assert.ok(i >= 0, text); return i }
  const seed = at('UX003_DEMO_STORE_ID="$MERQLOOM_C1_BINDING_STORE" UX003_CONFIRM=workspace-essentials pnpm --dir apps/backend exec medusa exec ./src/scripts/ux003-demo-catalog.ts')
  assert.ok(at('medusa db:migrate') < seed)
  assert.ok(at('export MERQLOOM_C1_BINDING_STORE=') < seed && at('export MERQLOOM_C1_BINDING_CHANNEL=') < seed)
  assert.ok(seed < at('launch backend'))
  // A failed or unfinished seed stops the side, with the fixture log tail.
  assert.match(stack, /ux003-demo-catalog\.ts >>\/tmp\/fixture\.log 2>&1 \|\| \{ tail -30 \/tmp\/fixture\.log; exit 1; \}/)
  assert.match(stack, /grep -q UX003_DEMO_CATALOG_COMPLETE \/tmp\/fixture\.log \|\| \{ echo "UX-003 seed did not complete"; tail -30 \/tmp\/fixture\.log; exit 1; \}/)
  // One stack script serves both sides: no side condition around the seed.
  assert.doesNotMatch(stack, /before|after|\$side/)
})
