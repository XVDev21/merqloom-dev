#!/usr/bin/env node
// VIS-02: build a private, static review gallery and progress index from manifests someone wrote and approved for review.
// It copies only the pictures a manifest names, never searches for them, records no approval and uploads nothing.
//   node scripts/visual-progress.mjs --captures <folder> --out <new folder> <manifest.json>...
// The manifest format and an example are in docs/verification/VIS-02.md.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const widths = [320, 390, 768, 1280, 1440]
export const themes = ['light', 'dark', 'system']
const sides = ['before', 'after']
const statuses = { proposed:'Proposed', captured:'Captured', verified:'Verified', merged:'Merged', live:'Live' }
const repository = 'https://github.com/XVDev21/merqloom-dev'
// A last catch for text someone pasted by mistake. It cannot see what a picture shows.
const secret = /(sk|pk|rk|whsec|ghp|gho|github_pat)_[A-Za-z0-9_]{12,}|eyJ[A-Za-z0-9_-]{16,}\.|AKIA[0-9A-Z]{16}|xox[abposr]-[A-Za-z0-9-]{10,}|bearer\s+[A-Za-z0-9._~+\/-]{16,}|session\w*\s*[=:]\s*[A-Za-z0-9._-]{16,}|PRIVATE KEY|(password|secret|token|cookie)\s*[=:]\s*\S|[\w.+-]+@[\w-]+\.\w|:\/\/[^/\s]*:[^/\s]*@/i

const fail = message => { throw new Error(message) }
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])
const slug = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,60}$/.test(value)

function shape(value, where, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${where} must be an object`)
  for (const key of Object.keys(value)) if (![...required, ...optional].includes(key)) fail(`${where}: unknown field ${key}`)
  for (const key of required) if (value[key] === undefined) fail(`${where}: ${key} is missing`)
  return value
}
function text(value, where) {
  if (typeof value !== 'string' || !value.trim() || value.length > 600) fail(`${where} must be text of 1 to 600 characters`)
  if (secret.test(value)) fail(`${where} looks like a secret or personal detail; remove it`)
  return value
}
const list = (value, where) => Array.isArray(value) ? value : fail(`${where} must be a list`)

// The sides a page or state declares. A declared side must name something: an empty path never just disappears.
const named = entry => sides.filter(side => {
  if (entry[side] === undefined) return false
  if (typeof entry[side] !== 'string' || !entry[side].trim()) fail(`${side} must be a picture path`)
  if (secret.test(entry[side])) fail(`a ${side} path looks like a secret or personal detail; rename the file`)
  return true
})

function read(file) {
  const m = shape(JSON.parse(readFileSync(file, 'utf8')), basename(file),
    ['id', 'title', 'base', 'tested', 'status', 'environment', 'data', 'outcome', 'limits', 'decision'],
    ['pr', 'head', 'density', 'pages', 'states', 'measures'])
  if (!slug(m.id)) fail('id must be lower-case letters, digits and hyphens')
  if (!Object.hasOwn(statuses, m.status)) fail(`status must be one of ${Object.keys(statuses).join(', ')}`)
  for (const key of ['base', 'tested', 'head']) if (m[key] !== undefined && !/^[0-9a-f]{7,40}$/.test(m[key])) fail(`${key} must be a commit SHA`)
  if (m.pr !== undefined && !(Number.isInteger(m.pr) && m.pr > 0)) fail('pr must be a pull request number')
  m.density ??= 1
  if (![1, 2, 3].includes(m.density)) fail('density must be 1, 2 or 3 device pixels per CSS pixel')
  for (const key of ['title', 'environment', 'data', 'outcome', 'decision']) text(m[key], key)
  list(m.limits, 'limits').forEach(item => text(item, 'limits'))
  m.pages = list(m.pages ?? [], 'pages'), m.states = list(m.states ?? [], 'states'), m.measures = list(m.measures ?? [], 'measures')
  for (const page of m.pages) {
    shape(page, 'pages', ['id', 'label', 'after'], ['before'])
    if (!slug(page.id)) fail('a page id must be lower-case letters, digits and hyphens')
    text(page.label, 'a page label')
    for (const side of named(page)) {
      if (!page[side].includes('{width}') || !page[side].includes('{theme}')) fail(`${page[side]}: a page path needs {width} and {theme}; use states for one picture`)
    }
  }
  const ids = m.pages.map(page => page.id), twice = ids.find((id, index) => ids.indexOf(id) !== index)
  if (twice) fail(`two pages share the id ${twice}`)
  for (const state of m.states) {
    shape(state, 'states', ['label', 'after'], ['before'])
    text(state.label, 'a state label')
    for (const side of named(state)) if (/[{}]/.test(state[side])) fail(`${state[side]}: a state names one picture, with no placeholders`)
  }
  for (const measure of m.measures) {
    shape(measure, 'measures', ['label', 'before', 'after', 'source'])
    Object.values(measure).forEach(value => text(value, 'a measure'))
  }
  if (!m.pages.length && !m.states.length && !m.measures.length) fail(`${m.id}: nothing to show`)
  return m
}

// The source of one named picture, or null when it was not captured.
function picture(captures, relative, width) {
  if (isAbsolute(relative) || relative.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) {
    fail(`${relative}: a picture path must be relative and stay inside the captures folder`)
  }
  if (!relative.endsWith('.png')) fail(`${relative}: only .png pictures are accepted`)
  let path = captures, stat
  for (const part of relative.split(/[\\/]/)) {
    path = join(path, part)
    stat = lstatSync(path, { throwIfNoEntry:false })
    if (!stat) return null
    if (stat.isSymbolicLink()) fail(`${relative}: symbolic link refused`)
  }
  if (!stat.isFile() || stat.size > 20 * 1024 ** 2) fail(`${relative}: not a file of at most 20 MB`)
  const head = readFileSync(path).subarray(0, 24)
  if (head.length < 24 || head.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || head.toString('latin1', 12, 16) !== 'IHDR') {
    fail(`${relative}: not a PNG picture`)
  }
  if (width && head.readUInt32BE(16) !== width) fail(`${relative} is ${head.readUInt32BE(16)} pixels wide, expected ${width}`)
  return path
}

// Everything is read and checked before anything is written.
function plan(manifest, captures) {
  const copies = new Map(), missing = [], paths = [], matrix = new Set()
  const take = (relative, name, label, width) => {
    const source = picture(captures, relative, width)
    if (!source) { missing.push(label); paths.push(relative); return null }
    copies.set(name, source)
    return `img/${name}`
  }
  const pages = manifest.pages.map(page => ({ ...page, sides:named(page).map(side => {
    const gaps = []
    const frames = widths.flatMap(width => themes.map(theme => {
      const relative = page[side].replaceAll('{width}', width).replaceAll('{theme}', theme)
      if (matrix.has(relative)) fail(`${relative} is named twice; each matrix picture needs its own file`)
      matrix.add(relative)
      const src = take(relative, `${side}-${page.id}-${width}-${theme}.png`, `${page.label} ${side} ${width} ${theme}`, width * manifest.density)
      if (!src) gaps.push(`${width} ${theme}`)
      return { width, theme, src, relative }
    }))
    return { side, frames, gaps }
  }) }))
  const states = manifest.states.map((state, index) => ({ ...state, shots:named(state).map(side => ({ side, relative:state[side],
    src:take(state[side], `state-${index + 1}-${side}.png`, `${state.label} ${side}`) })) }))
  return { ...manifest, pages, states, copies, missing, paths }
}

const style = `*{box-sizing:border-box}body{margin:auto;max-width:1400px;padding:clamp(14px,4vw,48px);font:16px/1.5 system-ui,sans-serif;color:#113d37;background:#f6f7f1}
header{background:#073c35;color:#fff;border-radius:24px;padding:clamp(18px,4vw,44px)}header a{color:#def675}h1,h2,h3{line-height:1.15;overflow-wrap:anywhere}h1{font-size:clamp(28px,4vw,48px);margin:.2em 0}
a{color:inherit;text-underline-offset:4px}p,li,dd{max-width:75ch;overflow-wrap:anywhere}dt{font-weight:700}dd{margin:0 0 8px}
fieldset{border:1px solid #60796d;border-radius:14px;margin:0 8px 8px 0;padding:8px 12px;display:inline-block;vertical-align:top}label{display:inline-block;padding:4px 10px 4px 0}
.row{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start}figure{margin:0;background:#fff;border-radius:16px;padding:12px;flex:1 1 300px;min-width:0}figcaption{font-weight:700;margin-bottom:8px}img{display:block;margin:auto;max-width:100%;height:auto}
.gap{border:2px dashed #a2561a;background:#fff4e3}table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:8px;border-bottom:1px solid #d5ded4;vertical-align:top}table{min-width:34rem}td{overflow-wrap:break-word}.wide{overflow-x:auto}form{margin-top:16px}
.wide:focus-visible{outline:3px solid #b35c0c}
a:focus-visible,input:focus-visible{outline:3px solid #b35c0c;outline-offset:3px}`
// The filters are radio buttons read by CSS, so the pages carry no script at all.
const hide = (name, values) => values.map(value => `body:has(#${name}-${value}:checked) [data-${name}]:not([data-${name}="${value}"]){display:none}`).join('\n')
const filter = (legend, name, options, chosen) => `<fieldset><legend>${legend}</legend>${options.map(([value, label]) =>
  `<label><input type="radio" name="${name}" id="${name}-${value}"${value === chosen ? ' checked' : ''}> ${label}</label>`).join('')}</fieldset>`
const document_ = (title, css, body) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'unsafe-inline'"><link rel="icon" href="data:,">
<title>${escape(title)}</title><style>${style}\n${css}</style>
${body}
<footer><p>Private local review. This page records no approval: visual approval and merge approval are given to the lead and recorded there.</p></footer></html>
`
const capital = word => word[0].toUpperCase() + word.slice(1)
const figure = (caption, src, alt, relative, data = '') => src
  ? `<figure${data}><figcaption>${escape(caption)}</figcaption><a href="${src}"><img loading="lazy" src="${src}" alt="${escape(alt)}"></a></figure>`
  : `<figure class="gap"${data}><figcaption>${escape(caption)}</figcaption><p>Missing: not captured. Expected ${escape(relative)}</p></figure>`
const total = widths.length * themes.length
const coverage = review => review.pages.flatMap(page => page.sides.map(({ side, gaps }) =>
  `<li>${escape(page.label)}, ${side}: ${total - gaps.length} of ${total}${gaps.length ? `. Missing ${gaps.join(', ')}` : ''}</li>`)).join('')
const pull = review => review.pr ? `<a href="${repository}/pull/${review.pr}">#${review.pr}</a>` : 'No pull request'

function gallery(review) {
  const revisions = [['Status, as the manifest states it', statuses[review.status]], ['Base', review.base], ['Tested', review.tested],
    ...(review.head ? [['Current head', review.head]] : []), ['Environment', review.environment], ['Data', review.data],
    ...(review.density > 1 ? [['Pixel density', `${review.density} device pixels per CSS pixel`]] : [])]
  const stale = review.head && !review.head.startsWith(review.tested) && !review.tested.startsWith(review.head)
  const pages = review.pages.map(page => `<section><h2>${escape(page.label)}</h2>${page.before ? '' : '<p>No before: a new screen.</p>'}<div class="row">${
    page.sides.flatMap(({ side, frames }) => frames.map(({ width, theme, src, relative }) => figure(`${capital(side)} · ${width} px · ${theme}`, src,
      `${page.label}, ${side}, ${width} pixels, ${theme}`, relative, ` data-w="${width}" data-t="${theme}"`))).join('')}</div></section>`).join('\n')
  const states = review.states.map(state => `<section><h3>${escape(state.label)}</h3><div class="row">${
    state.shots.map(({ side, src, relative }) => figure(capital(side), src, `${state.label}, ${side}`, relative)).join('')}</div></section>`).join('\n')
  const measures = review.measures.length ? `<h2>Measured results</h2><div class="wide" role="region" aria-label="Table, scrolls sideways" tabindex="0"><table><tr><th>Measure</th><th>Before</th><th>After</th><th>Source</th></tr>${
    review.measures.map(row => `<tr>${['label', 'before', 'after', 'source'].map(key => `<td>${escape(row[key])}</td>`).join('')}</tr>`).join('')}</table></div>` : ''
  return document_(`Merqloom · ${review.title}`, `${hide('w', widths)}\n${hide('t', themes)}`, `<header><p><a href="../index.html">Progress index</a> · ${pull(review)}</p>
<h1>${escape(review.title)}</h1><p>${escape(review.outcome)}</p></header>
<dl>${revisions.map(([term, value]) => `<dt>${term}</dt><dd>${escape(value)}</dd>`).join('')}</dl>
${stale ? '<p><strong>The current head differs from the tested commit. Recapture what changed before approving.</strong></p>' : ''}
<h2>Decision needed</h2><p>${escape(review.decision)}</p>
<h2>Limits</h2><ul>${review.limits.map(limit => `<li>${escape(limit)}</li>`).join('') || '<li>None stated.</li>'}</ul>
${review.pages.length ? `<h2>Coverage, five widths by three appearances</h2><ul>${coverage(review)}</ul>
<form>${filter('Width', 'w', [...widths.map(w => [w, `${w}`]), ['all', 'All']], 390)}${filter('Appearance', 't', [...themes.map(t => [t, capital(t)]), ['all', 'All']], 'light')}</form>` : ''}
${pages}
${states ? `<h2>Other states</h2>${states}` : ''}
${measures}`)
}

function index(reviews) {
  const rows = reviews.map(review => `<tr data-s="${review.status}"><td><a href="${review.id}/index.html">${escape(review.title)}</a></td><td>${pull(review)}</td>
<td>${statuses[review.status]}</td><td>${escape(review.tested)}</td><td>${review.copies.size}</td><td>${review.missing.length ? `${review.missing.length} missing` : 'None'}</td><td>${escape(review.decision)}</td></tr>`).join('\n')
  return document_('Merqloom · Progress', hide('s', Object.keys(statuses)), `<header><h1>Progress</h1><p>Local snapshot of the reviews named when this page was built.</p></header>
<form>${filter('Status', 's', [...Object.entries(statuses), ['all', 'All']], 'all')}</form>
<div class="wide" role="region" aria-label="Table, scrolls sideways" tabindex="0"><table><tr><th>Review</th><th>PR</th><th>Status</th><th>Tested</th><th>Pictures</th><th>Gaps</th><th>Decision needed</th></tr>
${rows}</table></div>`)
}

// Pictures are review material, not source: inside a checkout they belong under .git, where nothing tracks them.
function unlinked(path) {
  for (let part = path; part !== dirname(part); part = dirname(part)) {
    if (lstatSync(part, { throwIfNoEntry:false })?.isSymbolicLink()) fail(`${part}: symbolic link refused; give the real path`)
  }
}
function outside(out) {
  unlinked(out)
  if (existsSync(out)) fail(`${out} already exists; an earlier gallery is never overwritten`)
  if (out.split(sep).includes('.git')) return
  for (let folder = dirname(out); folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) fail(`${out} is inside a git work tree; write under its .git folder or outside it`)
  }
}

export function build({ manifests, captures, out }) {
  if (!manifests?.length || !captures || !out) fail('usage: visual-progress.mjs --captures <folder> --out <new folder> <manifest.json>...')
  const root = resolve(captures), target = resolve(out)
  unlinked(root)
  if (!lstatSync(root, { throwIfNoEntry:false })?.isDirectory()) fail(`${root} is not a folder`)
  outside(target)
  const reviews = manifests.map(file => plan(read(file), root))
  if (new Set(reviews.map(review => review.id)).size !== reviews.length) fail('two manifests share one id')
  for (const review of reviews) {
    mkdirSync(join(target, review.id, 'img'), { recursive:true, mode:0o700 })
    for (const [name, source] of review.copies) copyFileSync(source, join(target, review.id, 'img', name))
    writeFileSync(join(target, review.id, 'index.html'), gallery(review))
  }
  writeFileSync(join(target, 'index.html'), index(reviews))
  return reviews.map(({ id, copies, missing, paths }) => ({ id, copied:copies.size, missing:missing.length, ...(paths.length && { paths }) }))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { values, positionals } = parseArgs({ options:{ captures:{ type:'string' }, out:{ type:'string' } }, allowPositionals:true })
    for (const { id, copied, missing, paths = [] } of build({ manifests:positionals, ...values })) {
      console.log(`${id}: ${copied} pictures, ${missing} missing`)
      for (const path of paths) console.log(`  missing ${path}`)
    }
    console.log(`Open ${pathToFileURL(resolve(values.out, 'index.html')).href}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
