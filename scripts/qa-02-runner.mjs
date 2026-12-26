#!/usr/bin/env node
// QA-02: independent check that signing out leaves no cart behind. It tests a product commit with QA-01's harness, taken
// unchanged from its commit, in a throwaway worktree outside the checkout; only the browser spec is this task's own.
//   node scripts/qa-02-runner.mjs <candidate commit>
// Exit 1 when any F1 or preserved-behaviour step fails. F2, F3 and F4 are reported and do not decide the result.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from './visual-progress.mjs'

const harness = '6af6aea' // QA-01, pull request #179, not merged
// AUTH-01 gave the synthetic sign-in wiring in dx-a-browser.js a second argument, the configured address. Approved by the lead:
// the overlay's copy of #179's runner looks for the new first line. The spec passes the address. Nothing else changes.
const before = "'  const wire = async context => {'", after = "'  const wire = async (context, configured) => {'"
export function adapt(runner) {
  if (runner.split(before).length !== 2) throw new Error('the #179 wiring anchor was expected once; review the adapter')
  return runner.replace(before, () => after)
}
const cwd = fileURLToPath(new URL('../', import.meta.url))

export function verdict(steps) {
  if (!steps.some(step => step.title.startsWith('F1 · '))) throw new Error('no F1 step ran, so nothing was proved')
  return steps.filter(step => !step.pass && !/^F[234] · /.test(step.title)).map(step => step.title)
}

export function review(made, { candidate, failed }) {
  return { ...made, id:'qa-02', title:'Cart privacy after sign-out', tested:candidate,
    outcome:failed.length ? `${failed.length} privacy or preserved-behaviour step(s) fail.` : 'Every privacy and preserved-behaviour step passes.',
    decision:failed.length ? `${failed.length} step(s) fail: not acceptable for AUTH-02. See the steps marked FINDING.` : 'None from these steps.',
    limits:['Synthetic sign-in only.', 'F2, F3 and F4 are reported separately and do not decide the result.',
      'Expiry by waiting out the hour and the kept database rows are not checked here.'] }
}

function main() {
  const git = (folder, ...args) => {
    const result = spawnSync('git', args, { cwd:folder, encoding:'utf8' })
    if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().slice(-300)}`)
    return result.stdout.trim()
  }
  if (process.argv.length !== 3) throw new Error('usage: node scripts/qa-02-runner.mjs <candidate commit>')
  if (git(cwd, 'status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const candidate = git(cwd, 'rev-parse', '--short', '--verify', process.argv[2] + '^{commit}')
  const handoffs = join(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const scratch = mkdtempSync(join(tmpdir(), 'merqloom-qa02-')), overlay = join(scratch, 'overlay')
  let failed
  try {
    git(cwd, 'worktree', 'add', '-q', '--detach', overlay, candidate)
    git(overlay, 'checkout', harness, '--', 'scripts/qa-01-runner.mjs', 'scripts/qa-01-browser.js', 'scripts/qa-01.test.mjs')
    const runner = join(overlay, 'scripts/qa-01-runner.mjs')
    writeFileSync(runner, adapt(readFileSync(runner, 'utf8')))
    copyFileSync(join(cwd, 'scripts/qa-02-browser.js'), join(overlay, 'scripts/qa-01-browser.js'))
    git(overlay, 'add', 'scripts')
    git(overlay, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'throwaway QA-02 overlay, never pushed')
    console.log(`Product under test ${candidate}; harness ${harness} with the wiring adapter; spec ${git(cwd, 'rev-parse', '--short', 'HEAD')}.`)
    const run = spawnSync(process.execPath, ['scripts/qa-01-runner.mjs'], { cwd:overlay, encoding:'utf8', maxBuffer:64 * 1024 ** 2 })
    process.stdout.write(run.stdout.split('\n').filter(line => /^(PASS|FINDING|Journey|Disposable|== browser)/.test(line)).join('\n') + '\n')
    const gallery = /^Gallery: (.*)\/index\.html$/m.exec(run.stdout)?.[1]
    if (run.status !== 0 || !gallery) throw new Error(`the harness did not complete: ${(run.stderr + run.stdout).trim().slice(-800)}`)
    const id = gallery.slice(gallery.lastIndexOf('-') + 1), shots = join(handoffs, `qa-01-shots-${id}`)
    const results = JSON.parse(readFileSync(join(shots, 'results.json'), 'utf8'))
    failed = verdict(results.steps)
    const manifest = join(shots, 'manifest-qa-02.json')
    writeFileSync(manifest, JSON.stringify(review(JSON.parse(readFileSync(join(shots, 'manifest.json'), 'utf8')), { candidate, failed }), null, 2))
    build({ manifests:[manifest], captures:handoffs, out:join(dirname(gallery), `qa-02-gallery-${id}`) })
    rmSync(gallery, { recursive:true }) // made by this run a moment ago, under the QA-01 name
    console.log(`Gallery: ${join(handoffs, `qa-02-gallery-${id}`, 'index.html')}`)
    console.log(failed.length ? `FAIL: ${failed.join(' | ')}` : 'PASS: no privacy or preserved-behaviour step failed.')
    if (failed.length) process.exitCode = 1
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', overlay], { cwd })
    rmSync(scratch, { recursive:true, force:true })
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 2 }
}
