// c5-phases: [["gate-off", "off"], ["read-states", "on"], ["lifecycle", "on"], ["writes", "on"], ["exceptions", "on"], ["render", "on"]]
// C5-U browser specification: the Mappings and Exceptions sections of native Admin, in the disposable runtime of
// scripts/c5-runner.mjs only, which sets globalThis.C5 = { phase, base, control }. Synthetic data only.
//
//   gate-off     off  The Suppliers screen is as before: no new section, one mappings probe, no detail route content.
//   read-states  on   Loading, empty, failed read with retry, read-only and denied.
//   lifecycle    on   Draft validation, create, approve, stock action, cost, confirmed retire, refusals, legacy adoption.
//   writes       on   Pending, conflict, landed conflict, retry after a lost request and after a lost answer, denial mid-page.
//   exceptions   on   Price, currency and stock kinds from real state, skipped import rows, then two stubbed link states.
//   render       on   320 to 1440 px, light, dark and system, 200% text, keyboard focus and reduced motion.
//
// Page-load reads are delayed or failed with page.route, since the control faults are one-shot and a route mounts twice.
// Stubbed with page.route, because the stack cannot produce them on demand: the truly empty list and queue, an unfinished
// retirement, and a reconciliation item. Each is marked where it is used.
async page => {
  const { phase, base, control } = globalThis.C5
  const findings = []
  const find = message => findings.push(message)
  const expect = (value, message) => { if (!value) find(`${phase}: ${message}`) }
  const requests = []
  const onRequest = request => requests.push({ url: request.url(), method: request.method() })
  const onError = error => find('page error: ' + String(error.message).slice(0, 160))
  page.on('request', onRequest)
  page.on('pageerror', onError)
  page.setDefaultTimeout(15000)

  const ctl = async (path, data) => {
    const response = data === undefined ? await page.request.get(control + path) : await page.request.post(control + path, { data })
    const body = await response.json()
    if (!response.ok()) throw new Error(`control ${path}: ${body.error}`)
    return body
  }
  const fault = (mode, route) => ctl('/fault', { mode, route })
  // The control faults are one-shot, and the cancelled first read of a route mount would use one up, so a page-load read
  // is faulted in the browser until the returned function lifts it.
  const faultRead = async (mode, pattern) => {
    const handler = async route => {
      if (mode === 'down') return route.fulfill({ status: 503, body: '' })
      await page.waitForTimeout(4000)
      await route.continue().catch(() => {})
    }
    await page.route(pattern, handler)
    return () => page.unroute(pattern, handler)
  }
  const listRead = /\/admin\/supplier\/mappings\?/
  const detailRead = /\/admin\/supplier\/mappings\/[^/?]+$/
  const all = ['read', 'import', 'retry', 'map']
  const signIn = async (permissions = all) => {
    const operator = await ctl('/operator', { permissions })
    await page.goto(base + '/app/login')
    await page.locator('input[name="email"]').fill(operator.email)
    await page.locator('input[name="password"]').fill(operator.password)
    await page.locator('button[type="submit"]').click()
    await page.waitForURL(url => !url.pathname.endsWith('/login'))
  }

  const exceptions = page.locator('#mq-supplier-exceptions')
  const mappings = page.locator('#mq-supplier-mappings')
  const see = (text, scope = page) => scope.getByText(text).first().waitFor().catch(() => find(`${phase}: did not see ${text}`))
  const heading = name => page.getByRole('heading', { level: 1, name }).waitFor().catch(() => find(`${phase}: no heading ${name}`))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const openSuppliers = async () => {
    await page.goto(base + '/app/suppliers')
    await page.getByRole('heading', { name: 'Stock freshness' }).waitFor()
  }
  const pick = async (label, option) => {
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  const chooseVariant = async sku => {
    await page.getByRole('searchbox', { name: 'Find a variant by title or SKU' }).fill(sku)
    await button('Find variant').click()
    await page.getByRole('radio', { name: new RegExp(sku) }).click()
  }
  // Opens the form and creates a draft. It does not wait for a result, so each caller states what it expects.
  const draft = async (externalSku, variantSku, amount) => {
    await openSuppliers()
    await mappings.getByText('New mapping').click()
    await page.locator('#mapping-sku').fill(externalSku)
    await chooseVariant(variantSku)
    if (amount) await page.locator('#mapping-cost').fill(amount)
    await button('Create draft').click()
  }
  // The same session as the page, for arranging state and for a second writer.
  const api = async (path, body) => {
    const url = base + '/admin/supplier/' + path
    const response = body === undefined ? await page.request.get(url) : await page.request.post(url, { data: body, headers: { origin: base } })
    const result = await response.json().catch(() => null)
    if (!response.ok()) throw new Error(`${path} answered ${response.status()} ${result?.error?.code ?? ''}`)
    return result
  }
  const listed = async externalSku => (await api('mappings?offset=0')).mappings.find(item => item.externalSku === externalSku && item.status !== 'retired')
  const ensureApproved = async (externalSku, variantSku, cost) => {
    const fixture = await ctl('/fixture')
    let mapping = await listed(externalSku)
    if (!mapping) mapping = (await api('mappings', { supplierId: fixture.suppliers.north.id, externalSku, variantId: fixture.variants[variantSku].id, cost,
      idempotencyKey: 'arrange-' + externalSku })).mapping
    if (mapping.status === 'draft' && !mapping.cost) mapping = (await api(`mappings/${mapping.id}/cost`, { revision: mapping.revision, cost })).mapping
    if (mapping.status === 'draft') mapping = (await api(`mappings/${mapping.id}/approve`, { revision: mapping.revision })).mapping
    return mapping
  }
  const mappingUrl = id => `${base}/app/suppliers/mappings/${id}`
  const currentId = () => page.url().split('/').pop()
  const saveCost = async amount => {
    await page.locator('#cost-amount').fill(amount)
    await button('Save cost').click()
  }
  const retire = async (reason, confirm = true) => {
    await pick('Reason for retiring', reason)
    await button('Retire mapping').click()
    const dialog = page.locator('[role="alertdialog"]')
    await dialog.waitFor()
    await button(confirm ? 'Retire mapping' : 'Keep mapping', dialog).click()
    await dialog.waitFor({ state: 'detached' })
  }
  const fact = async name => (await page.locator('.mq-supplier-facts > div', { has: page.locator('dt', { hasText: name }) }).locator('dd').innerText()).trim()
  const row = (scope, sku, text) => scope.locator('li', { hasText: sku }).filter({ hasText: text })
  const shot = name => page.screenshot({ path: `/work/out/${phase}/${name}.png`, fullPage: true })

  const phases = {
    'gate-off': async () => {
      // An owner binding as MQ-204 wrote it: with the proof off, it must keep working unchanged.
      await signIn(['read', 'import', 'retry'])
      // Admin mounts an extension route twice, cancelling the first read, so count answers and compare with the screen's own read.
      const answered = []
      page.on('response', response => answered.push(response.url()))
      requests.length = 0
      await openSuppliers()
      await page.getByRole('heading', { name: 'Import history' }).waitFor()
      await page.waitForTimeout(1500)
      const probes = () => answered.filter(url => url.includes('/admin/supplier/mappings')).length
      const sent = path => requests.filter(item => item.url.includes('/admin/supplier/' + path)).length
      expect(await exceptions.count() === 0 && await mappings.count() === 0, 'a mapping section rendered with the proof off')
      expect(await page.getByText('Demo import SKU').count() === 0, 'the stock panel is labelled with the proof off')
      expect(probes() === 1, `expected one answered mappings probe, saw ${probes()}`)
      expect(sent('mappings') <= sent('overview'), `the probe was sent ${sent('mappings')} times, the screen's own read ${sent('overview')}`)
      expect(!requests.some(item => item.url.includes('/admin/supplier/exceptions')), 'the queue was requested with the proof off')
      await button('Refresh').click()
      await page.waitForTimeout(1500)
      expect(probes() === 1, `Refresh probed again (${probes()})`)
      await shot('suppliers')
      await page.goto(mappingUrl('smap_gate_off'))
      await see('This mapping is not available.')
    },

    'read-states': async () => {
      await signIn()
      let lift = await faultRead('hold', listRead)
      await openSuppliers()
      expect(await mappings.count() === 0 && await exceptions.count() === 0, 'a section flashed before the gate was known')
      await mappings.waitFor()
      await lift()
      await see('Demo import SKU POUCH-NATURAL')
      await see('Imported before review', exceptions)
      await see('C5-EXT-LEGACY', mappings)
      await shot('loaded')

      await fault('hold', 'exceptions')
      await openSuppliers()
      await see('Checking supplied variants…', exceptions)
      await see('Imported before review', exceptions)

      await fault('down', 'exceptions')
      await openSuppliers()
      await see('This does not mean there are none.', exceptions)
      expect(await exceptions.getByText(/No exceptions|blocking ·/).count() === 0 && await exceptions.locator('li').count() === 0,
        'a failed queue read looks like a result')
      await shot('queue-failed')
      await button('Try again', exceptions).click()
      await see('Imported before review', exceptions)

      lift = await faultRead('down', listRead)
      await openSuppliers()
      await see('Mappings could not be loaded.', mappings)
      await shot('mappings-failed')
      await lift()
      await button('Try again', mappings).click()
      await see('C5-EXT-LEGACY', mappings)

      // Stubbed: a deployment with no mapping at all.
      const emptyList = route => route.fulfill({ json: { mappings: [], nextOffset: null, canMap: true } })
      const emptyQueue = route => route.fulfill({ json: { asOf: new Date().toISOString(), exceptions: [] } })
      await page.route('**/admin/supplier/mappings?*', emptyList)
      await page.route('**/admin/supplier/exceptions', emptyQueue)
      await openSuppliers()
      await see('No mappings yet.', mappings)
      await see('No mappings yet, so there is nothing to check.', exceptions)
      await shot('empty')
      await page.unroute('**/admin/supplier/mappings?*', emptyList)
      await page.unroute('**/admin/supplier/exceptions', emptyQueue)

      await openSuppliers()
      await pick('Status', 'Retired')
      await see('No mappings with this status.', mappings)
      await pick('Status', 'Needs adoption')
      await see('C5-EXT-LEGACY', mappings)

      lift = await faultRead('hold', detailRead)
      await mappings.getByRole('link', { name: 'Open mapping C5-EXT-LEGACY' }).click()
      await see('Loading mapping…')
      await heading('Mapping C5-EXT-LEGACY')
      await lift()
      const legacy = page.url()

      await ctl('/binding', { permissions: ['read', 'import', 'retry'] })
      await openSuppliers()
      await see('You can view mappings but not change them.', mappings)
      expect(await mappings.getByText('New mapping').count() === 0, 'a read-only operator is offered a new mapping')
      await page.goto(legacy)
      await see('You can view this mapping but not change it.')
      expect(await button('Adopt for review').count() === 0, 'a read-only operator is offered adoption')
      await shot('read-only')

      await ctl('/binding', { permissions: ['import'] })
      await page.goto(base + '/app/suppliers')
      await see('Supplier operations are available to the configured store owner.')
      expect(await mappings.count() === 0 && await exceptions.count() === 0, 'a denied operator sees a mapping section')
      await page.goto(legacy)
      await see('You do not have access to this mapping.')
      await shot('denied')
      await ctl('/binding', { permissions: all })
    },

    lifecycle: async () => {
      await signIn()
      await openSuppliers()
      await mappings.getByText('New mapping').click()
      const focused = () => page.evaluate(() => document.activeElement?.id)
      await button('Create draft').click()
      await see('Enter the supplier’s SKU.')
      expect(await focused() === 'mapping-sku', 'the missing SKU field did not take focus')
      await page.locator('#mapping-sku').fill('C5-EXT-A')
      await button('Create draft').click()
      await see('Find and choose a variant.')
      await chooseVariant('C5-PRICED-A')
      await page.locator('#mapping-cost').fill('1.234')
      await button('Create draft').click()
      await see('at most two decimal places')
      await page.locator('#mapping-cost').fill('12.50')
      await button('Create draft').click()
      await heading('Mapping C5-EXT-A')
      expect(await fact('Supplier cost') === 'USD 12.50', 'the drafted cost is wrong')
      const a = currentId()

      await openSuppliers()
      expect(await row(exceptions, 'C5-EXT-A', 'Draft waiting for review').count() === 1, 'the draft is not queued')
      await exceptions.getByRole('link', { name: 'Review draft: C5-EXT-A' }).click()
      await heading('Mapping C5-EXT-A')
      await see('Approval uses the saved supplier cost, USD 12.50.')
      await button('Approve mapping').click()
      await see('Mapping approved.')
      await see('Approved')

      await openSuppliers()
      await row(exceptions, 'C5-EXT-A', 'No verified stock').waitFor()
      await exceptions.getByRole('link', { name: 'Import fresh stock: C5-EXT-A' }).click()
      await page.locator('#supplier-csv').waitFor({ state: 'visible' }).catch(() => find(`${phase}: the import form did not open`))
      expect(await focused() === 'mq-supplier-stock', 'the stock action did not move the keyboard to the import')
      const imported = await ctl('/stock', { externalSku: 'C5-EXT-A', variantSku: 'C5-PRICED-A', quantity: 5, ageMinutes: 1 })
      expect(imported.status === 200, `the stock import answered ${imported.status}`)
      await button('Refresh').click()
      await row(exceptions, 'C5-EXT-A', 'No verified stock').waitFor({ state: 'detached' }).catch(() => find(`${phase}: fresh stock did not clear the item`))

      await page.goto(mappingUrl(a))
      await saveCost('13.00')
      await see('Cost saved.')
      await see('USD 13.00')

      await button('Retire mapping').click()
      await see('Choose a reason before retiring.')
      expect(await page.locator('[role="alertdialog"]').count() === 0, 'asked to confirm without a reason')
      await retire('Wrong SKU', false)
      expect((await api(`mappings/${a}`)).mapping.status === 'approved', 'keeping the mapping still retired it')
      await button('Retire mapping').click()
      await see('cannot be used again')
      await page.waitForTimeout(400) // the dialog fades in
      await shot('retire-confirm')
      await button('Retire mapping', page.locator('[role="alertdialog"]')).click()
      await see('Mapping retired.')
      await see('This supplier SKU stays reserved')

      await draft('C5-EXT-A', 'C5-PRICED-A')
      await see('This supplier SKU is already in use')
      await draft('C5-EXT-D', 'C5-DRAFT')
      await see('This variant is not available in the store.')

      await openSuppliers()
      await exceptions.getByRole('link', { name: 'Adopt for review: C5-EXT-LEGACY' }).click()
      await heading('Mapping C5-EXT-LEGACY')
      const legacyId = currentId()
      await button('Adopt for review').click()
      await see('Adopted as a draft.')
      await page.waitForURL(url => !url.pathname.endsWith(legacyId))
      // The adopted draft still has the imported stock link, so retiring it asks first.
      await pick('Reason for retiring', 'Replaced')
      await button('Retire mapping').click()
      await see('The variant stops receiving stock through the imported mapping.')
      await button('Keep mapping', page.locator('[role="alertdialog"]')).click()
      await page.locator('[role="alertdialog"]').waitFor({ state: 'detached' })
      expect((await api(`mappings/${currentId()}`)).mapping.status === 'draft', 'keeping the adopted draft still retired it')
      await saveCost('8.00')
      await see('Cost saved.')
      await button('Approve mapping').click()
      await see('Mapping approved.')
    },

    writes: async () => {
      await signIn()
      await draft('C5-EXT-B', 'C5-PRICED-B')
      await heading('Mapping C5-EXT-B')
      const id = currentId()
      expect(await button('Approve mapping').isDisabled(), 'approval is offered without a cost')
      await see('Add the supplier cost before approving.')

      await fault('hold', 'write')
      await saveCost('6.00')
      await see('Saving the cost…')
      await see('Cost saved.')
      const otherWriter = async amount => {
        const { mapping } = await api(`mappings/${id}`)
        await api(`mappings/${id}/cost`, { revision: mapping.revision, cost: { amount, currency: 'USD' } })
      }
      await page.reload()
      await heading('Mapping C5-EXT-B')
      await otherWriter(700)
      await saveCost('8.00')
      await see('This mapping changed before your request.')
      await button('Reload mapping').click()
      await see('USD 7.00')
      expect(await page.locator('#cost-amount').inputValue() === '8.00', 'a conflict discarded the local edit')
      await shot('conflict')

      await page.reload()
      await heading('Mapping C5-EXT-B')
      await otherWriter(900)
      await saveCost('9.00')
      await see('This change is already saved.')

      await page.reload()
      await heading('Mapping C5-EXT-B')
      await fault('down', 'write')
      await button('Approve mapping').click()
      await see('We could not confirm the change.')
      await shot('unconfirmed')
      await button('Retry').click()
      await see('Mapping approved.')

      await fault('lose', 'write')
      await retire('Replaced')
      await see('This change is already saved.')
      expect((await api(`mappings/${id}`)).mapping.status === 'retired', 'the retirement did not land')

      await fault('lose', 'write')
      await draft('C5-EXT-C', 'C5-NO-USD')
      await see('We could not confirm the change.')
      await button('Retry create').click()
      await heading('Mapping C5-EXT-C')
      const reviews = (await ctl('/state')).reviews.filter(item => item.external_sku === 'C5-EXT-C')
      expect(reviews.length === 1, `a retried draft made ${reviews.length} rows`)

      await draft('C5-EXT-E', 'C5-NO-USD')
      await see('This variant already has a draft or approved mapping.')
      await page.getByRole('link', { name: 'Open the mapping for C5-EXT-C' }).click()
      await heading('Mapping C5-EXT-C')

      await ctl('/binding', { permissions: ['read', 'import', 'retry'] })
      await saveCost('4.00')
      await see('You no longer have permission to change mappings.')
      await button('Save cost').waitFor({ state: 'detached' }).catch(() => find(`${phase}: write controls stayed after denial`))
      await shot('denied-write')
      await ctl('/binding', { permissions: all })
    },

    exceptions: async () => {
      await signIn()
      await ensureApproved('C5-EXT-C', 'C5-NO-USD', { amount: 400, currency: 'USD' })
      const cheap = await ensureApproved('C5-EXT-CHEAP', 'C5-CHEAP', { amount: 600, currency: 'USD' })
      await ensureApproved('C5-EXT-PHP', 'C5-SOUTH', { amount: 50000, currency: 'PHP' })
      await openSuppliers()
      await row(exceptions, 'C5-EXT-C', 'No USD price').filter({ hasText: 'Blocks selling' }).waitFor()
      expect(await row(exceptions, 'C5-EXT-CHEAP', 'Price at or below cost').filter({ hasText: 'To review' }).count() === 1, 'no advisory for price at or below cost')
      expect(await row(exceptions, 'C5-EXT-PHP', 'Cost in another currency').filter({ hasText: 'To review' }).count() === 1, 'no advisory for another currency')
      const summary = await exceptions.getByText(/blocking ·/).innerText()
      const counted = [await exceptions.locator('li', { hasText: 'Blocks selling' }).count(), await exceptions.locator('li', { hasText: 'To review' }).count()]
      expect(summary.startsWith(`${counted[0]} blocking · ${counted[1]} to review`), `summary "${summary}" disagrees with ${counted}`)
      await shot('queue')

      await exceptions.getByRole('link', { name: 'Ask for a USD price: C5-EXT-C' }).click()
      await heading('Mapping C5-EXT-C')
      expect(/\/app\/products\/[^/]+\/variants\/[^/]+$/.test(await page.getByRole('link', { name: 'Open variant' }).getAttribute('href') ?? ''), 'no native variant link')

      const stock = async (quantity, ageMinutes, kind) => {
        await ctl('/stock', { externalSku: 'C5-EXT-CHEAP', variantSku: 'C5-CHEAP', quantity, ageMinutes })
        await openSuppliers()
        await row(exceptions, 'C5-EXT-CHEAP', kind).waitFor().catch(() => find(`${phase}: no ${kind} item`))
      }
      await stock(3, 20, 'Stock out of date')
      await stock(0, 2, 'Supplier out of stock')
      // An older observation is rejected, which leaves the latest refresh failed.
      await stock(1, 60, 'Stock import failed')

      // Skipped rows, through the real form.
      await openSuppliers()
      await page.getByText('Import stock', { exact: true }).click()
      await page.evaluate(() => {
        const now = new Date().toISOString()
        const csv = `external_sku,variant_sku,quantity,observed_at\nC5-EXT-CHEAP,C5-CHEAP,3,${now}\nC5-EXT-NONE,C5-PRICED-A,1,${now}\n`
        const files = new DataTransfer()
        files.items.add(new File([csv], 'c5.csv', { type: 'text/csv' }))
        const input = document.querySelector('#supplier-csv')
        input.files = files.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await button('Import CSV').click()
      await see(/Skipped row \d+: no mapping\./)
      await shot('skipped-rows')

      // Stubbed: an unfinished retirement and a reconciliation, neither of which the control endpoint can force.
      const item = (kind, action) => ({ kind, owner: 'operator', blocking: true, action, ageFrom: new Date().toISOString(), ageSeconds: 7200,
        mappingRef: cheap.id, reference: { supplierCode: cheap.supplierCode, externalSku: 'C5-EXT-CHEAP', variantSku: 'C5-CHEAP' } })
      let linked = false
      const queue = route => route.fulfill({ json: { asOf: new Date().toISOString(),
        exceptions: [item('MAPPING_UNAVAILABLE', 'check-variant-stock-setup'), item('RECONCILIATION', 'escalate-import')] } })
      const detail = async route => {
        const response = await route.fetch()
        const json = await response.json()
        json.mapping.linked = linked
        await route.fulfill({ response, json })
      }
      await page.route('**/admin/supplier/exceptions', queue)
      await page.route(`**/admin/supplier/mappings/${cheap.id}`, detail)
      await openSuppliers()
      await exceptions.getByRole('link', { name: 'Retirement not finished: C5-EXT-CHEAP' }).waitFor()
      await see('Escalate the import', exceptions)
      expect(await exceptions.getByRole('button', { name: /clear|resolve|dismiss/i }).count() === 0, 'a queue item offers to clear something')
      await exceptions.getByRole('link', { name: 'Retirement not finished: C5-EXT-CHEAP' }).click()
      await see('Retire the mapping again to finish.')
      expect(await button('Retire mapping').count() === 1, 'no way to finish the retirement')
      expect(await button('Save cost').count() === 0, 'a cost change is offered while the retirement is unfinished')
      await shot('unfinished-retirement')
      linked = true
      // The row reads the same before its detail arrives, so wait for that read before judging the label.
      const read = page.waitForResponse(response => response.url().endsWith(`/admin/supplier/mappings/${cheap.id}`))
      await openSuppliers()
      await read
      await exceptions.getByRole('link', { name: 'Check variant stock setup: C5-EXT-CHEAP' }).waitFor()
      await page.unrouteAll({ behavior: 'wait' })
    },

    render: async () => {
      await signIn()
      const mapping = await ensureApproved('C5-EXT-CHEAP', 'C5-CHEAP', { amount: 600, currency: 'USD' })
      const views = [['suppliers', base + '/app/suppliers', '#mq-supplier-mappings li'], ['mapping', mappingUrl(mapping.id), '.mq-supplier-facts']]
      const settle = () => page.waitForTimeout(400)
      const open = async (url, ready) => {
        await page.goto(url)
        await page.locator(ready).first().waitFor()
        if (url.endsWith('/suppliers')) {
          await page.locator('#mq-supplier-exceptions li').first().waitFor()
          await mappings.getByText('New mapping').click()
        }
        await settle()
      }
      const measure = () => page.evaluate(() => {
        const root = document.querySelector('.mq-suppliers')
        const edge = root.getBoundingClientRect().right
        const parse = value => (value.match(/[\d.]+/g) ?? []).map(Number)
        const solid = element => { for (let node = element; node; node = node.parentElement) { const bg = parse(getComputedStyle(node).backgroundColor); if (bg.length === 3 || bg[3] > 0.99) return bg.slice(0, 3) } return [255, 255, 255] }
        const light = rgb => { const [r, g, b] = rgb.map(value => { const s = value / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
        const faint = [], wide = [], small = []
        for (const element of root.querySelectorAll('*')) {
          const box = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          if (!box.width || !box.height || style.visibility === 'hidden' || element.closest('details:not([open]) > :not(summary)')) continue
          if (box.right > edge + 0.5 || box.right > document.documentElement.clientWidth + 0.5) wide.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 30)}"`)
          if (window.innerWidth <= 390 && element.matches('button:not([role=radio]),summary,a,input:not([type=radio]):not([type=hidden])') && box.height < 44)
            small.push(`${element.tagName.toLowerCase()} "${(element.textContent || element.id).trim().slice(0, 30)}" ${Math.round(box.height)}px`)
          const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
          if (!own || element.closest('button:disabled,[aria-hidden="true"]')) continue
          const bg = solid(element), fg = parse(style.color)
          const alpha = fg[3] ?? 1
          const mixed = fg.slice(0, 3).map((value, index) => value * alpha + bg[index] * (1 - alpha))
          const [low, high] = [light(mixed), light(bg)].sort((a, b) => a - b)
          const size = parseFloat(style.fontSize)
          const needed = size >= 24 || (size >= 18.66 && parseInt(style.fontWeight, 10) >= 700) ? 3 : 4.5
          const ratio = (high + .05) / (low + .05)
          if (ratio < needed) faint.push(`"${element.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`)
        }
        return { wide: wide.slice(0, 4), small: small.slice(0, 6), faint: faint.slice(0, 6) }
      })
      for (const [name, url, ready] of views) {
        for (const [theme, scheme] of [['light', 'light'], ['dark', 'dark'], ['system', 'light'], ['system', 'dark']]) {
          await page.emulateMedia({ colorScheme: scheme })
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto(base + '/app/suppliers')
          await page.evaluate(value => localStorage.setItem('medusa_admin_theme', value), theme)
          await open(url, ready)
          for (const width of [320, 390, 768, 1280, 1440]) {
            await page.setViewportSize({ width, height: 900 })
            await settle()
            const label = `${name} ${width}px ${theme}/${scheme}`
            const result = await measure()
            expect(!result.wide.length, `${label}: wider than the page: ${result.wide.join(' | ')}`)
            expect(!result.small.length, `${label}: targets under 44px: ${result.small.join(' | ')}`)
            expect(!result.faint.length, `${label}: low contrast: ${result.faint.join(' | ')}`)
            await shot(`${name}-${width}-${theme}-${scheme}`)
          }
        }
        await page.evaluate(() => localStorage.setItem('medusa_admin_theme', 'light'))
        await page.emulateMedia({ colorScheme: 'light' })
        for (const width of [320, 1280]) {
          await page.setViewportSize({ width, height: 900 })
          await open(url, ready)
          await page.addStyleTag({ content: 'html{font-size:200% !important}' })
          await settle()
          const result = await measure()
          expect(!result.wide.length, `${name} ${width}px at 200% text: wider than the page: ${result.wide.join(' | ')}`)
          await shot(`${name}-${width}-text-200`)
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await open(url, ready)
        // Medusa buttons carry a shadow at rest, so a ring is a difference between the focused and resting looks.
        await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important }' })
        const stops = []
        for (let i = 0; i < 90; i++) {
          await page.keyboard.press('Tab')
          const stop = await page.evaluate(() => {
            const element = document.activeElement
            if (!element?.closest('.mq-suppliers')) return null
            const look = () => [element, ...element.querySelectorAll('*')].map(node => {
              const style = getComputedStyle(node)
              return `${style.outlineStyle === 'none' ? 'none' : style.outlineStyle + style.outlineWidth + style.outlineColor} ${style.boxShadow}`
            }).join()
            const focused = look()
            element.blur()
            const resting = look()
            element.focus()
            return { name: (element.textContent || element.id || element.tagName).trim().slice(0, 30), ring: focused !== resting }
          })
          if (stop) stops.push(stop)
        }
        expect(stops.length > 3, `${name}: the keyboard reached only ${stops.length} stops`)
        for (const stop of stops) expect(stop.ring, `${name}: no visible focus on "${stop.name}"`)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await open(url, ready)
        const running = await page.evaluate(() => document.getAnimations().filter(animation =>
          animation.playState === 'running' && animation.effect?.target?.closest?.('.mq-suppliers')).length)
        expect(running === 0, `${name}: ${running} animations run under reduced motion`)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
      }
      await page.emulateMedia({ colorScheme: null })
    },
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find(`${phase}: stopped: ${String(error.message).split('\n')[0]}`) }
  page.off('request', onRequest)
  page.off('pageerror', onError)
  if (findings.length) {
    await page.screenshot({ path: `/work/out/${phase}/fail-${phase}.png`, fullPage: true }).catch(() => {})
    throw new Error(`${phase}: ${findings.length} finding${findings.length === 1 ? '' : 's'}\n` + findings.slice(0, 30).join('\n'))
  }
  return `${phase} passed`
}
