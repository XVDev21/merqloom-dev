#!/usr/bin/env node
// F3 browser proof. It runs a product commit in QA-01's harness, as scripts/qa-02-runner.mjs does (throwaway worktree
// outside the checkout, the same approved wiring adapter), with this task's spec. Neither QA-01 nor QA-02 is changed.
//   node scripts/f3-runner.mjs <product commit>
// Exit 1 when any step fails, 2 when the run does not complete.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { adapt } from './qa-02-runner.mjs'
import { build } from './visual-progress.mjs'

const harness = '6af6aea' // QA-01, pull request #179, not merged
const cwd = fileURLToPath(new URL('../', import.meta.url))

export function verdict(steps) {
  if (!steps.some(step => step.title.startsWith('F3 · '))) throw new Error('no F3 step ran, so nothing was proved')
  return steps.filter(step => !step.pass).map(step => step.title)
}

function main() {
  const git = (folder, ...args) => {
    const result = spawnSync('git', args, { cwd:folder, encoding:'utf8' })
    if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().slice(-300)}`)
    return result.stdout.trim()
  }
  if (process.argv.length !== 3) throw new Error('usage: node scripts/f3-runner.mjs <product commit>')
  if (git(cwd, 'status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const product = git(cwd, 'rev-parse', '--short', '--verify', process.argv[2] + '^{commit}')
  const handoffs = join(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const scratch = mkdtempSync(join(tmpdir(), 'merqloom-f3-')), overlay = join(scratch, 'overlay')
  try {
    git(cwd, 'worktree', 'add', '-q', '--detach', overlay, product)
    git(overlay, 'checkout', harness, '--', 'scripts/qa-01-runner.mjs', 'scripts/qa-01-browser.js', 'scripts/qa-01.test.mjs')
    const runner = join(overlay, 'scripts/qa-01-runner.mjs')
    writeFileSync(runner, adapt(readFileSync(runner, 'utf8')))
    copyFileSync(join(cwd, 'scripts/f3-browser.js'), join(overlay, 'scripts/qa-01-browser.js'))
    git(overlay, 'add', 'scripts')
    git(overlay, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'throwaway F3 overlay, never pushed')
    console.log(`Product under test ${product}; harness ${harness}; spec ${git(cwd, 'rev-parse', '--short', 'HEAD')}.`)
    const run = spawnSync(process.execPath, ['scripts/qa-01-runner.mjs'], { cwd:overlay, encoding:'utf8', maxBuffer:64 * 1024 ** 2 })
    process.stdout.write(run.stdout.split('\n').filter(line => /^(PASS|FINDING|Journey|Disposable|== browser)/.test(line)).join('\n') + '\n')
    const gallery = /^Gallery: (.*)\/index\.html$/m.exec(run.stdout)?.[1]
    if (run.status !== 0 || !gallery) throw new Error(`the harness did not complete: ${(run.stderr + run.stdout).trim().slice(-800)}`)
    const id = gallery.slice(gallery.lastIndexOf('-') + 1), shots = join(handoffs, `qa-01-shots-${id}`)
    const failed = verdict(JSON.parse(readFileSync(join(shots, 'results.json'), 'utf8')).steps)
    const manifest = join(shots, 'manifest-f3.json'), made = JSON.parse(readFileSync(join(shots, 'manifest.json'), 'utf8'))
    writeFileSync(manifest, JSON.stringify({ ...made, id:'f3', title:'Cart removal in the ownership proof profile', tested:product,
      outcome:failed.length ? `${failed.length} step(s) fail.` : 'Every step passes.',
      limits:['Synthetic sign-in and PHP demo catalog.', 'The ownership proof is not part of a default install.'],
      decision:failed.length ? 'See the steps marked FINDING.' : 'Visual approval of the line that replaces Remove.' }, null, 2))
    build({ manifests:[manifest], captures:handoffs, out:join(dirname(gallery), `f3-gallery-${id}`) })
    rmSync(gallery, { recursive:true }) // made by this run a moment ago, under the QA-01 name
    console.log(`Gallery: ${join(handoffs, `f3-gallery-${id}`, 'index.html')}`)
    console.log(failed.length ? `FAIL: ${failed.join(' | ')}` : 'PASS: every step passed.')
    if (failed.length) process.exitCode = 1
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', overlay], { cwd })
    rmSync(scratch, { recursive:true, force:true })
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 2 }
}
