// VIS-02: the local review gallery builder. Synthetic pictures in temporary folders only.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'
import { build, themes, widths } from './visual-progress.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const made = []
afterEach(() => made.splice(0).forEach(folder => rmSync(folder, { recursive:true, force:true })))

function setup(change = {}, { skip = () => false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'merqloom-vis-'))
  made.push(folder)
  const captures = join(folder, 'captures')
  for (const side of ['before', 'after']) {
    mkdirSync(join(captures, side), { recursive:true })
    for (const width of widths) for (const theme of themes) {
      if (!skip(side, width, theme)) writeFileSync(join(captures, side, `cart-${width}-${theme}.png`), png)
    }
  }
  const manifest = { id:'dx-9', title:'Cart', pr:9, base:'1234567', tested:'89abcde', status:'captured', environment:'Disposable stack',
    data:'Synthetic', outcome:'See the cart.', limits:['Signed out only.'], decision:'Approve the look?',
    pages:[{ id:'cart', label:'Cart', before:'before/cart-{width}-{theme}.png', after:'after/cart-{width}-{theme}.png' }], ...change }
  const file = join(folder, 'dx-9.json')
  writeFileSync(file, JSON.stringify(manifest))
  return { folder, captures, file, out:join(folder, 'out') }
}
const run = ({ file, captures, out }) => build({ manifests:[file], captures, out })
const read = (s, path = 'dx-9/index.html') => readFileSync(join(s.out, path), 'utf8')

test('a full set gives a portable gallery and an index, with the revisions and no approval claimed', () => {
  const s = setup()
  assert.deepEqual(run(s), [{ id:'dx-9', copied:30, missing:0 }])
  const page = read(s)
  for (const text of ['#9', '1234567', '89abcde', 'Captured', 'Disposable stack', 'Signed out only.', '15 of 15']) assert.ok(page.includes(text), text)
  assert.ok(existsSync(join(s.out, 'dx-9/img/after-cart-320-dark.png')))
  assert.ok(!page.includes(s.captures) && !/<script/i.test(page), 'no source paths and no script')
  assert.match(page, /records no approval/)
  assert.match(read(s, 'index.html'), /href="dx-9\/index\.html"/)
})

test('missing pictures are named, per side, never filled in', () => {
  const s = setup({}, { skip:(side, width, theme) => side === 'before' && width === 320 && theme !== 'light' })
  assert.deepEqual(run(s), [{ id:'dx-9', copied:28, missing:2 }])
  assert.match(read(s), /13 of 15[\s\S]*320 dark, 320 system/)
  assert.match(read(s, 'index.html'), />2 missing</)
})

test('a new page says it has no before; extra states and measured results are shown', () => {
  const s = setup({ pages:[{ id:'new', label:'New page', after:'after/cart-{width}-{theme}.png' }],
    states:[{ label:'200% text', after:'after/cart-320-light.png' }],
    measures:[{ label:'Test files run', before:'16', after:'52', source:'CI-OFFLINE.md' }] })
  run(s)
  for (const text of ['No before: a new screen', '200% text', 'Test files run', '>52<', 'CI-OFFLINE.md']) assert.ok(read(s).includes(text), text)
})

test('metadata is escaped', () => {
  const s = setup({ title:'<img src=x onerror=alert(1)>', outcome:'a "quoted" & <b>bold</b>' })
  run(s)
  for (const html of [read(s), read(s, 'index.html')]) assert.ok(!html.includes('<img src=x') && !html.includes('<b>bold'))
})

test('unsafe paths, links and non-pictures are refused and nothing is written', () => {
  const page = after => ({ pages:[{ id:'cart', label:'Cart', after }] })
  const refused = (change, expected, prepare = () => {}) => {
    const s = setup(change)
    prepare(s)
    assert.throws(() => run(s), expected)
    assert.ok(!existsSync(s.out), 'nothing written')
  }
  refused(page('../outside/{width}-{theme}.png'), /inside the captures folder/)
  refused(page('/etc/{width}-{theme}.png'), /inside the captures folder/)
  refused(page('after/{width}-{theme}.svg'), /\.png/)
  refused({ states:[{ label:'x', after:'after/link.png' }] }, /symbolic link/, s => symlinkSync(join(s.captures, 'after/cart-320-dark.png'), join(s.captures, 'after/link.png')))
  refused(page('linked/cart-{width}-{theme}.png'), /symbolic link/, s => symlinkSync(join(s.captures, 'after'), join(s.captures, 'linked')))
  refused({}, /not a PNG/, s => writeFileSync(join(s.captures, 'after/cart-320-dark.png'), 'secret text'))
  refused({ id:'../x' }, /id/)
  refused({ status:'approved' }, /status/)
  refused({ tested:'main' }, /tested/)
  refused({ surprise:1 }, /surprise/)
  refused({ outcome:'token sk_live_abcdefghijklmnop' }, /looks like a secret/)
  refused({ limits:['ask someone@example.com'] }, /looks like a secret/)
})

test('an existing gallery is never overwritten, and pictures never land in a work tree', () => {
  const s = setup()
  run(s)
  assert.throws(() => run(s), /already exists/)
  const t = setup()
  mkdirSync(join(t.folder, '.git'))
  assert.throws(() => run(t), /git work tree/)
  assert.equal(build({ manifests:[t.file], captures:t.captures, out:join(t.folder, '.git', 'review') })[0].copied, 30)
})
