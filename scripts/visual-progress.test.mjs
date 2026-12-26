// VIS-02: the local review gallery builder. Synthetic pictures in temporary folders only.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'
import { build, themes, widths } from './visual-progress.mjs'

// Only the header is read: signature, then the IHDR chunk with the width and height.
const png = width => {
  const file = Buffer.alloc(33)
  file.write('89504e470d0a1a0a0000000d', 'hex')
  file.write('IHDR', 12)
  file.writeUInt32BE(width, 16)
  file.writeUInt32BE(10, 20)
  return file
}
const made = []
afterEach(() => made.splice(0).forEach(folder => rmSync(folder, { recursive:true, force:true })))

function setup(change = {}, { skip = () => false, density = 1 } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'merqloom-vis-'))
  made.push(folder)
  const captures = join(folder, 'captures')
  for (const side of ['before', 'after']) {
    mkdirSync(join(captures, side), { recursive:true })
    for (const width of widths) for (const theme of themes) {
      if (!skip(side, width, theme)) writeFileSync(join(captures, side, `cart-${width}-${theme}.png`), png(width * density))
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
  assert.deepEqual(run(s), [{ id:'dx-9', copied:28, missing:2, paths:['before/cart-320-dark.png', 'before/cart-320-system.png'] }])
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

test('a matrix needs its own picture for every width and appearance, on every side and page', () => {
  const pages = (...list) => ({ pages:list.map(entry => ({ id:'cart', label:'Cart', ...entry })) })
  const after = 'after/cart-{width}-{theme}.png', before = 'before/cart-{width}-{theme}.png'
  for (const [change, expected] of [
    [pages({ after:'after/cart-320-light.png' }), /\{width\} and \{theme\}/],
    [pages({ after:'after/cart-{width}-light.png' }), /\{width\} and \{theme\}/],
    [pages({ after:'' }), /after must be a picture path/],
    [pages({ after, before:'' }), /before must be a picture path/],
    [pages({ after, before:null }), /before must be a picture path/],
    [pages({ after }, { after:before }), /two pages share the id cart/],
    [pages({ after, before:after }), /named twice/],
    [pages({ after }, { id:'again', after }), /named twice/],
    [{ states:[{ label:'x', after:'' }] }, /after must be a picture path/],
    [{ states:[{ label:'x', after }] }, /one picture/],
  ]) {
    const s = setup(change)
    assert.throws(() => run(s), expected, JSON.stringify(change))
    assert.ok(!existsSync(s.out))
  }
})

test('a picture that is not there is reported with the path it was expected at', () => {
  const s = setup({ states:[{ label:'200% text', after:'after/large.png' }] }, { skip:(side, width, theme) => side === 'after' && width === 768 && theme === 'dark' })
  const [result] = run(s)
  assert.deepEqual(result.paths, ['after/cart-768-dark.png', 'after/large.png'])
  for (const path of result.paths) assert.ok(read(s).includes(path), path)
})

test('a picture must be as wide as its viewport, times a stated pixel density', () => {
  const s = setup()
  writeFileSync(join(s.captures, 'after/cart-390-dark.png'), png(320))
  assert.throws(() => run(s), /390-dark\.png is 320 pixels wide, expected 390/)
  assert.ok(!existsSync(s.out))
  const double = setup({ density:2 }, { density:2 })
  assert.equal(run(double)[0].copied, 30)
  assert.match(read(double), /2 device pixels/)
  assert.throws(() => run(setup({}, { density:2 })), /expected 320/)
  assert.throws(() => run(setup({ density:1.5 })), /density/)
})

test('a symbolic link above the captures folder or the output is refused', () => {
  const s = setup()
  symlinkSync(s.folder, join(s.folder, 'alias'))
  assert.throws(() => run({ ...s, captures:join(s.folder, 'alias/captures') }), /symbolic link/)
  assert.throws(() => run({ ...s, out:join(s.folder, 'alias/out') }), /symbolic link/)
  // A link whose name hides a work tree must not get pictures into it.
  mkdirSync(join(s.folder, 'tree/.git'), { recursive:true })
  mkdirSync(join(s.folder, 'plain'))
  symlinkSync(join(s.folder, 'tree'), join(s.folder, 'plain/.git'))
  assert.throws(() => run({ ...s, out:join(s.folder, 'plain/.git/out') }), /symbolic link/)
  symlinkSync(join(s.folder, 'nowhere'), s.out)
  assert.throws(() => run(s), /symbolic link/)
  assert.ok(!existsSync(join(s.folder, 'tree/out')))
})

test('common credential shapes are refused in text and in picture paths', () => {
  // Assembled here so that no secret scanner mistakes these invented values for real ones.
  const fake = 'a1b2c3d4'.repeat(4)
  for (const value of ['Authorization: Bearer ' + fake, 'key ' + 'AKIA' + 'ABCD1234EFGH5678', 'xox' + 'b-123456789012-' + fake.slice(0, 12), 'merqloom_session=' + fake]) {
    assert.throws(() => run(setup({ outcome:value })), /looks like a secret/, value)
  }
  const after = `${fake}/session=${fake}/cart-{width}-{theme}.png`
  for (const change of [{ pages:[{ id:'cart', label:'Cart', after }] }, { states:[{ label:'x', after:'merqloom_session=' + fake + '.png' }] }]) {
    assert.throws(() => run(setup(change)), /looks like a secret/)
  }
  assert.equal(run(setup({ outcome:'The bearer of a receipt sees their session end; the session: signed out.' }))[0].copied, 30)
})
