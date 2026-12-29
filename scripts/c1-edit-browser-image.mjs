// C1-EDIT-1 · the browser image for the screen captures and journeys. Base and candidate must be seen by the same browser, so the
// image is built once from the recipe the caller passes (browserRecipe of scripts/c1-edit-stack.mjs), recorded by its immutable ID
// with the Chromium version found inside it, and only verified afterwards. Anything that no longer matches the record throws; the
// record is removed by hand to rebuild. There is no command line: nothing builds unless a supervised caller asks, because the
// build needs network access for apt and npm.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export const PLAYWRIGHT_CLI = '0.1.24'
const imageId = /^sha256:[a-f0-9]{64}$/

async function localId(exec, reference) {
  const result = await exec(['docker', 'image', 'inspect', '--format', '{{.Id}}', reference], { allowFailure:true })
  const id = result.stdout.trim()
  return result.status === 0 && imageId.test(id) ? id : null
}

// Asks the built image itself, with no network.
async function versions(exec, id, labels) {
  const ask = async (entrypoint, ...args) => {
    const result = await exec(['docker', 'run', '--rm', '--network', 'none', '--memory', '512m', '--memory-swap', '512m',
      ...labels.flatMap(label => ['--label', label]), '--entrypoint', entrypoint, id, ...args], { allowFailure:true, timeout:120000 })
    return result.status === 0 ? result.stdout : ''
  }
  const chromium = /^Chromium (\d+(?:\.\d+){3})/.exec(await ask('chromium', '--version'))?.[1]
  if (!chromium) throw new Error('the image did not report a Chromium version')
  let playwrightCli
  try {
    playwrightCli = JSON.parse(await ask('npm', 'ls', '--global', '--depth=0', '--json')).dependencies['@playwright/cli'].version
  } catch {}
  if (playwrightCli !== PLAYWRIGHT_CLI) throw new Error(`the image's playwright CLI is ${playwrightCli ?? 'missing'}, not ${PLAYWRIGHT_CLI}`)
  return { chromium, playwrightCli }
}

// exec is the caller's deps.exec: (argv, options) -> { status, stdout, stderr }. Returns the record; pass record.id as the
// browser image for both candidates and start it with --entrypoint sleep.
export async function ensureBrowserImage({ depsImage, recipe, recordFile, exec, labels = [] }) {
  if (!recordFile) throw new Error('a record file is required: base and candidate must reuse one recorded image')
  if (recipe.split('\n')[0] !== `FROM ${depsImage}` || !new RegExp(`@playwright/cli@${PLAYWRIGHT_CLI.replaceAll('.', '\\.')}(?![\\w.-])`).test(recipe)) {
    throw new Error(`the recipe must start from the deps image and install @playwright/cli@${PLAYWRIGHT_CLI}`)
  }
  const depsImageId = await localId(exec, depsImage)
  if (!depsImageId) throw new Error(`the deps image ${depsImage} is not available locally`)
  const recipeSha256 = createHash('sha256').update(recipe).digest('hex')

  if (existsSync(recordFile)) {
    const record = JSON.parse(readFileSync(recordFile, 'utf8'))
    if (record.recipeSha256 !== recipeSha256) throw new Error('the recipe differs from the recorded one')
    if (record.depsImageId !== depsImageId) throw new Error('the deps image differs from the recorded one')
    if (!imageId.test(record.id) || await localId(exec, record.id) !== record.id) throw new Error('the recorded image is not available')
    const found = await versions(exec, record.id, labels)
    if (found.chromium !== record.chromium) throw new Error(`Chromium is ${found.chromium}, recorded ${record.chromium}`)
    return record
  }

  const build = await exec(['docker', 'build', '--pull=false', '--quiet', '-'], { input:recipe, allowFailure:true, timeout:900000 })
  const id = build.stdout.trim()
  if (build.status !== 0 || !imageId.test(id)) throw new Error(`the browser image build failed (exit ${build.status})`)
  const record = { id, depsImage, depsImageId, recipeSha256, ...await versions(exec, id, labels) }
  writeFileSync(recordFile + '.tmp', JSON.stringify(record, null, 2) + '\n')
  renameSync(recordFile + '.tmp', recordFile)
  return record
}
