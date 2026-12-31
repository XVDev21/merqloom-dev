// Milestone A (Opus): the dx-a --profile run reports host memory and swap-out around the run, so a pass also answers the swap question.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMeminfo, parseVmstat, sample, report } from './host-memory.mjs'

const meminfo = 'MemTotal:       16066560 kB\nMemFree:         1048576 kB\nMemAvailable:    3145728 kB\n'
const vmstat = 'pgpgin 1\npswpin 5\npswpout 120\npgfault 9\n'

test('parses MemAvailable in kB and pswpout in pages', () => {
  assert.equal(parseMeminfo(meminfo), 3145728)
  assert.equal(parseVmstat(vmstat), 120)
})

test('a missing field is null, never a guessed zero', () => {
  assert.equal(parseMeminfo('MemTotal: 1 kB\n'), null)
  assert.equal(parseVmstat('pswpin 5\n'), null)
})

test('sample reads both files through the injected reader', () => {
  const files = { '/proc/meminfo': meminfo, '/proc/vmstat': vmstat }
  const value = sample(path => files[path], () => 1000)
  assert.deepEqual(value, { availableKiB: 3145728, pswpout: 120, at: 1000 })
})

test('an unreadable /proc gives an unknown sample instead of throwing', () => {
  assert.deepEqual(sample(() => { throw new Error('no proc') }, () => 5), { availableKiB: null, pswpout: null, at: 5 })
})

test('the report states available memory before and after and the swap-out delta', () => {
  const line = report({ availableKiB: 3145728, pswpout: 120, at: 0 }, { availableKiB: 2097152, pswpout: 13182, at: 60000 })
  assert.equal(line, 'host memory: available 3.00 GiB at start, 2.00 GiB at cleanup; host-wide swap-out +13062 pages (51.0 MiB) in between (net, not attributed to this run; minimum not sampled)')
})

test('with no swap-out the report says 0, and unknown values are named unknown', () => {
  assert.match(report({ availableKiB: 1048576, pswpout: 7, at: 0 }, { availableKiB: 1048576, pswpout: 7, at: 1 }), /swap-out \+0 pages \(0\.0 MiB\)/)
  assert.match(report({ availableKiB: null, pswpout: null, at: 0 }, { availableKiB: 1, pswpout: 2, at: 1 }), /available unknown at start.*swap-out unknown/)
})

test('dx-a --profile samples before the run and reports in cleanup; other modes are unchanged', async () => {
  const { readFileSync } = await import('node:fs')
  const runner = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.match(runner, /import \{ sample, report \} from '\.\/host-memory\.mjs'/)
  assert.match(runner, /const memoryBefore = profile \|\| prices \|\| redirect \? sample\(\) : null/) // B2-Q prices and Milestone A redirect report memory too; other modes unchanged
  assert.match(runner, /if \(memoryBefore\) console\.log\(report\(memoryBefore, sample\(\)\)\)/)
})
