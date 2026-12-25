#!/usr/bin/env node
// MQ-401-2-T: offline check of pnpm-lock.yaml against the pinned advisory table. No network, no dependencies.
// Exit 1 on a locked version inside a listed range that is not a named residual, or on a residual that no longer matches.
//   node scripts/mq401-2-advisories.mjs
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const semver = text => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!match) throw new Error('Not a version: ' + text)
  return { core:match.slice(1, 4).map(Number), pre:match[4]?.split('.') ?? [] }
}
function compare(left, right) {
  const a = semver(left), b = semver(right)
  for (let part = 0; part < 3; part++) if (a.core[part] !== b.core[part]) return Math.sign(a.core[part] - b.core[part])
  if (!a.pre.length || !b.pre.length) return Math.sign(b.pre.length - a.pre.length)
  for (let part = 0; part < Math.max(a.pre.length, b.pre.length); part++) {
    const x = a.pre[part], y = b.pre[part]
    if (x === y) continue
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    const numeric = [x, y].map(value => /^\d+$/.test(value))
    if (numeric[0] && numeric[1]) return Math.sign(Number(x) - Number(y))
    if (numeric[0] !== numeric[1]) return numeric[0] ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}
const operators = { '<':c => c < 0, '<=':c => c <= 0, '>':c => c > 0, '>=':c => c >= 0, '=':c => c === 0 }
// The GitHub advisory form: comma-separated comparators that all have to hold.
export const inRange = (version, range) => range.split(',').every(part => {
  const match = /^\s*(<=|>=|<|>|=)\s*(\S+)\s*$/.exec(part)
  if (!match) throw new Error('Unknown range: ' + range)
  return operators[match[1]](compare(version, match[2]))
})

const unquote = text => text.replace(/^'(.*)'$/, '$1')
// Only the parts of a version 9 lockfile that the check reads: importers, package keys and snapshot edges.
export function parseLock(text) {
  if (!/^lockfileVersion: '9\.0'$/m.test(text)) throw new Error('Unsupported lockfileVersion')
  const packages = [], importers = new Map(), snapshots = new Map()
  let section, node, group, dependency
  // A version that does not start with a digit is an alias and already names its package.
  const target = (name, version) => version.startsWith('link:') ? null : /^\d/.test(version) ? `${name}@${version}` : version
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const indent = line.length - line.trimStart().length
    const body = line.trim()
    if (indent === 0) { section = body.replace(/:.*$/, ''); node = group = undefined; continue }
    if (!['importers', 'packages', 'snapshots'].includes(section)) continue
    if (indent === 2) {
      const key = unquote(body.replace(/:( \{\})?$/, ''))
      group = undefined
      if (section === 'packages') {
        const at = key.indexOf('@', 1)
        packages.push({ name:key.slice(0, at), version:key.slice(at + 1) })
      } else {
        node = []
        ;(section === 'importers' ? importers : snapshots).set(key, node)
      }
      continue
    }
    if (section === 'packages') continue
    if (indent === 4) { group = /^(dependencies|devDependencies|optionalDependencies):$/.test(body); continue }
    if (!group) continue
    if (indent === 6) {
      if (section === 'importers') { dependency = unquote(body.replace(/:$/, '')); continue }
      const at = body.indexOf(': ')
      const next = target(unquote(body.slice(0, at)), unquote(body.slice(at + 2)))
      if (next) node.push(next)
    } else if (section === 'importers' && body.startsWith('version: ')) {
      const next = target(dependency, unquote(body.slice(9)))
      if (next) node.push(next)
    }
  }
  return { packages, importers, snapshots }
}

const bare = id => id.replace(/\(.*$/, '')
// Shortest path from each workspace package to every locked name@version it reaches.
function reach({ importers, snapshots }) {
  const found = new Map()
  for (const [importer, direct] of importers) {
    const seen = new Set()
    const queue = direct.map(id => [id, [importer]])
    for (const [id, trail] of queue) {
      if (seen.has(id)) continue
      seen.add(id)
      const path = [...trail, bare(id)]
      const paths = found.get(bare(id)) ?? found.set(bare(id), new Map()).get(bare(id))
      if (!paths.has(importer)) paths.set(importer, path)
      for (const next of snapshots.get(id) ?? []) queue.push([next, path])
    }
  }
  return found
}

export function check(text, table) {
  const lock = parseLock(text)
  const paths = reach(lock)
  const open = [], residual = [], stale = []
  for (const entry of table) {
    const hits = lock.packages.filter(locked => locked.name === entry.package && inRange(locked.version, entry.range))
    for (const { version } of hits) {
      const id = `${entry.package}@${version}`
      const all = [...paths.get(id)?.values() ?? []].sort((a, b) => a.length - b.length)
      const parents = [...new Set([...lock.snapshots].filter(([, next]) => next.some(child => bare(child) === id)).map(([parent]) => bare(parent)))]
      ;(entry.residual ? residual : open).push({ ...entry, version, path:all[0] ?? [], importers:all.map(path => path[0]), parents })
    }
    if (entry.residual && !hits.length) stale.push(entry)
  }
  return { open, residual, stale }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url)
  const read = path => readFileSync(new URL(path, root), 'utf8')
  const table = JSON.parse(read('docs/verification/MQ-401-2-advisories.json'))
  const { open, residual, stale } = check(read('pnpm-lock.yaml'), table)
  const line = found => `#${found.alert} ${found.severity} ${found.package}@${found.version} (${found.range}; patched ${found.patched})`
  for (const found of open) console.log(`OPEN ${line(found)}\n  ${found.path.join(' > ')}\n  parents: ${found.parents.join(', ')}`)
  for (const found of residual) console.log(`RESIDUAL ${line(found)}: ${found.residual}`)
  for (const entry of stale) console.log(`STALE residual #${entry.alert} ${entry.package}: no locked version is in range`)
  console.log(`${table.length} alerts: ${open.length} open findings, ${residual.length} residual, ${stale.length} stale`)
  if (open.length || stale.length) process.exitCode = 1
}
