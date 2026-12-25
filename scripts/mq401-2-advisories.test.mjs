// MQ-401-2-T (docs/handoffs/MQ-401-2-DEPENDENCIES.md). Offline: reads files only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { check, inRange, parseLock } from './mq401-2-advisories.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

const lock = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      tool:
        specifier: ^1.0.0
        version: 1.0.0

  apps/shop:
    dependencies:
      '@scope/top':
        specifier: ^2.0.0
        version: 2.0.0(react@19.0.0)
      local:
        specifier: workspace:*
        version: link:../local

packages:

  '@scope/top@2.0.0':
    resolution: {integrity: sha512-a}

  deep@1.2.3:
    resolution: {integrity: sha512-b}

  deep@2.0.0:
    resolution: {integrity: sha512-c}

  tool@1.0.0:
    resolution: {integrity: sha512-d}

snapshots:

  '@scope/top@2.0.0(react@19.0.0)':
    dependencies:
      renamed: deep@1.2.3

  deep@1.2.3: {}

  deep@2.0.0: {}

  tool@1.0.0:
    optionalDependencies:
      deep: 2.0.0
`
const row = extra => ({ alert: 1, ghsa: 'GHSA-test', severity: 'high', package: 'deep', range: '>= 1.0.0, < 1.2.4', patched: '1.2.4', ...extra })

test('ranges follow semver order, prereleases included', () => {
  const cases = [
    ['1.2.3', '>= 1.0.0, < 1.2.4', true], ['1.2.4', '>= 1.0.0, < 1.2.4', false], ['0.9.9', '>= 1.0.0, < 1.2.4', false],
    ['5.10.0', '<= 5.10.0', true], ['5.10.1', '<= 5.10.0', false], ['1.10.0', '< 1.9.0', false],
    ['8.17.1', '>= 7.0.0-alpha.0, < 8.18.0', true], ['7.0.0-alpha.1', '>= 7.0.0-alpha.0, < 8.18.0', true],
    ['4.0.0-rc.1', '>= 4.0.0-rc.0, < 6.1.6', true], ['8.18.0-rc.1', '< 8.18.0', true], ['1.2.3+build.1', '= 1.2.3', true],
  ]
  for (const [version, range, expected] of cases) assert.equal(inRange(version, range), expected, `${version} in ${range}`)
  assert.throws(() => inRange('1.0.0', '^1.0.0'), /range/)
})

test('the lockfile parser reads scoped names, aliases and every locked version', () => {
  assert.deepEqual(parseLock(lock).packages.map(({ name, version }) => `${name}@${version}`),
    ['@scope/top@2.0.0', 'deep@1.2.3', 'deep@2.0.0', 'tool@1.0.0'])
  assert.throws(() => parseLock("lockfileVersion: '6.0'\n"), /lockfileVersion/)
})

test('a listed version is reported with its path from the workspace package, through an alias', () => {
  const { open, residual, stale } = check(lock, [row()])
  assert.deepEqual(open.map(found => [found.version, found.path.join(' > ')]), [['1.2.3', 'apps/shop > @scope/top@2.0.0 > deep@1.2.3']])
  assert.deepEqual([residual, stale], [[], []])
})

test('a named residual is not open, and a residual that no longer matches is stale', () => {
  assert.equal(check(lock, [row({ residual: 'needs a new major' })]).open.length, 0)
  assert.equal(check(lock, [row({ residual: 'needs a new major' })]).residual.length, 1)
  assert.deepEqual(check(lock, [row({ range: '< 1.0.0', residual: 'gone' })]).stale.map(entry => entry.alert), [1])
})

test('the pinned table holds the 28 alerts that were open on b6a8e88', () => {
  const table = JSON.parse(read('docs/verification/MQ-401-2-advisories.json'))
  assert.equal(table.length, 28)
  assert.equal(new Set(table.map(entry => entry.alert)).size, 28)
  for (const entry of table) {
    assert.match(entry.ghsa, /^GHSA-/)
    assert.equal(inRange(entry.patched, entry.range), false, `${entry.package} ${entry.patched} is outside ${entry.range}`)
  }
})

test('the repository lockfile holds no listed version except named residuals', () => {
  const { open, stale } = check(read('pnpm-lock.yaml'), JSON.parse(read('docs/verification/MQ-401-2-advisories.json')))
  assert.deepEqual(open.map(found => `#${found.alert} ${found.package}@${found.version}`), [])
  assert.deepEqual(stale.map(entry => entry.alert), [])
})
