// Milestone A (Opus): host memory and swap-out around a heavy run. Read-only from /proc; an unreadable value is reported as unknown.
import { readFileSync } from 'node:fs'

const field = (text, pattern) => { const found = pattern.exec(text); return found ? Number(found[1]) : null }
export const parseMeminfo = text => field(text, /^MemAvailable:\s+(\d+) kB$/m)
export const parseVmstat = text => field(text, /^pswpout (\d+)$/m)

export function sample(read = path => readFileSync(path, 'utf8'), now = Date.now) {
  const at = now()
  try { return { availableKiB: parseMeminfo(read('/proc/meminfo')), pswpout: parseVmstat(read('/proc/vmstat')), at } }
  catch { return { availableKiB: null, pswpout: null, at } }
}

const gib = kib => kib === null ? 'unknown' : (kib / 1048576).toFixed(2) + ' GiB'
export function report(before, after) {
  const delta = before.pswpout === null || after.pswpout === null ? null : after.pswpout - before.pswpout
  // A swap page is 4 KiB on this host.
  const swap = delta === null ? 'swap-out unknown' : `swap-out +${delta} pages (${(delta * 4 / 1024).toFixed(1)} MiB)`
  // Host-wide and net between start and cleanup: not attributed to this run, and the lowest point between is not sampled.
  return `host memory: available ${gib(before.availableKiB)} at start, ${gib(after.availableKiB)} at cleanup; host-wide ${swap} in between (net, not attributed to this run; minimum not sampled)`
}
