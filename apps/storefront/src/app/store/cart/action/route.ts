import { NextRequest } from 'next/server'
import { readCappedForm } from '../../body-limit'
import { privateResponse, redirectForm, sameOrigin } from '../../form-security'
import { getProduct, isSupplierProofProduct } from '../../catalog'
import { buyerForCart, checkCartOwner, getSessionCart, readBuyer, signInPath } from '../../buyer-session'
import { createCart, native, StoreFailure } from '../../cart-native'
import { addedPrice, confirmedMetadata, confirmedPath, priceChanges, priceGate, pricesToken, readCurrentPrices } from '../price-change'
import { browserSessionActive, clearSession, createSession, readSession, saveSession, withSessionLock } from '../../session'

const safeQuantity = (value: FormDataEntryValue | null) => {
  const input = typeof value === 'string' ? value : ''
  const number = Number(input)
  return /^[1-9]\d*$/.test(input) && Number.isSafeInteger(number) && number <= 999 ? number : null
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return privateResponse(403, 'Forbidden')
  // Enhance only Add. Native forms and all other actions keep their redirect.
  // Derive feedback from the final guarded outcome, never from a client flag alone.
  let inlineAdd = false
  function respond(path: string) {
    if (!inlineAdd) return redirectForm(request, path)
    const added = path === '/store/cart?notice=updated'
    // A transport or session-save failure can follow a committed write.
    const uncertain = path === '/store/cart?error=service'
    const body = uncertain ? { added: null } : added ? { added } : { added, next: path }
    const response = privateResponse(uncertain ? 503 : added ? 200 : 409, JSON.stringify(body))
    response.headers.set('Content-Type', 'application/json; charset=utf-8')
    return response
  }
  try {
    const form = await readCappedForm(request)
    if (!form) return privateResponse(413, 'Payload Too Large')
    const action = form.get('action')
    inlineAdd = action === 'add' && request.headers?.get('x-merqloom-add') === '1'
    let current = await readSession()
    if (action === 'reset') {
      if (!current.token || !current.session) {
        await clearSession(current.token)
        if (current.expiredAccount) await createSession(undefined, current.expiredAccount)
        return respond('/store/cart?notice=reset')
      }
      const token = current.token
      const reset = await withSessionLock(token, async () => {
        const { session } = await readSession()
        if (session) await buyerForCart(session)
        if (session?.account && !await browserSessionActive(token)) return '/store/cart?error=expired'
        if (session?.phase === 'completing') return '/store/checkout?error=uncertain'
        await clearSession(token)
        // The browser stays linked to its signed-in buyer, so expiry still covers the next cart.
        if (session?.account) await createSession({ subject: session.account.subject, expiresAt: session.account.expiresAt, signIn: session.account.signIn, state: 'linked' })
        else if (session?.priorExpiry) await createSession(undefined, session.priorExpiry)
        return '/store/cart?notice=reset'
      })
      return respond(reset.busy ? '/store/cart?error=busy' : reset.value)
    }
    if (!['add', 'update', 'remove', 'accept-prices'].includes(String(action))) return respond('/store/cart?error=invalid')
    if (current.expired && !(current.detached && action === 'add')) return respond('/store/cart?error=expired')
    if (!current.session && action !== 'add') return respond('/store/cart?error=expired')

    const quantity = action === 'remove' || action === 'accept-prices' ? null : safeQuantity(form.get('quantity'))
    if (action !== 'remove' && action !== 'accept-prices' && quantity === null) return respond('/store/cart?error=quantity')
    const handle = String(form.get('handle') ?? '')
    const variantId = String(form.get('variant_id') ?? '')
    if (action === 'add' && (!/^[a-z0-9-]{1,128}$/.test(handle) || !/^variant_[A-Za-z0-9]{1,100}$/.test(variantId))) {
      return respond('/store/cart?error=unavailable')
    }
    if (!current.session) current = { ...await createSession(undefined, current.expiredAccount), expired: false }
    const token = current.token!
    const result = await withSessionLock(token, async () => {
      const { session } = await readSession()
      if (!session) return '/store/cart?error=expired'
      let buyer = await buyerForCart(session)
      if (session.phase === 'completing') return '/store/checkout?error=uncertain'
      if (session.phase === 'complete') return '/store/confirmation'
      // An adopted cart belongs to the account and cannot be changed from the storefront yet.
      if ((session.account?.adopted || session.account?.retrieved) && session.cartId) return '/store/cart?error=account'
      // F4-R1: while this account's saved-cart lookup is unavailable and the browser holds no cart (a foreign pointer was let go,
      // or discovery could not answer), nothing is created, direct or supplier alike: Try again on the account page comes first.
      // Nothing is saved and the marker stays.
      if (action === 'add' && !session.cartId && session.account?.cartLookup === 'unavailable') return '/store/cart?error=account'
      // F4: a kept, unconfirmed guest pointer stays marked (cartLookup) until a change succeeds, so every getSessionCart here,
      // the source switch included, checks it before any line write. Once this browser's own cart changes, the lookup result
      // no longer describes it and is cleared with that save.
      const product = action === 'add' ? await getProduct(handle) : undefined
      const variant = product?.variants?.find(item => item.id === variantId)
      const supplier = isSupplierProofProduct(product)
      let replaceEmptyCart = false
      if (action === 'add') {
        if (product?.handle !== handle || (!supplier && product?.metadata?.source !== 'direct') || !variant?.manage_inventory ||
          typeof variant.inventory_quantity !== 'number' || variant.inventory_quantity < quantity! || !variant.calculated_price) return '/store/cart?error=unavailable'
        if (session.cartId && Boolean(session.supplierBuyerId) !== supplier) {
          const previous = await getSessionCart(session, buyer?.access)
          if (previous.completed_at) return '/store/cart?error=expired'
          if (previous.items?.length !== 0) return '/store/cart?error=separate'
          replaceEmptyCart = true
          buyer = undefined
        }
        if (supplier && !buyer) buyer = await readBuyer() ?? undefined
        if (supplier && !buyer) return signInPath(`/store/${handle}?variant=${variantId}`)
      }
      const access = buyer?.access
      if (!session.cartId || replaceEmptyCart) {
        if (action !== 'add') return '/store/cart?error=expired'
        const buyerId = buyer?.customer.id
        // Create and validate the new source's first line before replacing the session binding.
        const firstLine = access || replaceEmptyCart ? {variant_id:variantId,quantity:quantity!,metadata:addedPrice(variant!)} : undefined
        const cart = checkCartOwner(await createCart(access, firstLine), buyerId)
        session.cartId = cart.id
        session.supplierBuyerId = buyerId
        session.phase = 'open'
        if (session.account?.cartLookup) delete session.account.cartLookup
        await saveSession(token, session)
        if (firstLine) return '/store/cart?notice=updated'
      }
      const cart = await getSessionCart(session, access)
      if (cart.completed_at) return '/store/cart?error=expired'
      if (action === 'accept-prices') {
        // B2: "Review changes and continue". Each changed line is updated natively with its own quantity, which reprices it to
        // the current calculated price, and records that price as agreed. It applies only to the prices the buyer was shown:
        // if anything changed again since, nothing is written and the cart shows the new prices.
        // A product that can't be read is never confirmed blind: nothing is written.
        const current = await readCurrentPrices(cart, getProduct)
        if (!current.complete) return '/store/cart?error=unavailable'
        const changes = priceChanges(cart, current.prices)
        if (changes.length && pricesToken(changes) !== String(form.get('prices') ?? '')) return '/store/cart?error=prices'
        // Lines are written one by one. If one write fails, the lines already written keep their confirmed price, and the
        // generic catch answers error=unavailable or error=service; the cart then shows only the lines still changed.
        for (const change of changes) {
          const line = cart.items.find(item => item.id === change.id)!
          await native(`carts/${session.cartId}/line-items/${line.id}`, { quantity: line.quantity, metadata: confirmedMetadata(line, change.to, cart.currency_code) }, 'POST', access)
        }
        if (changes.length) {
          const after = await getSessionCart(session, access)
          if (await priceGate(after, getProduct)) return '/store/cart?error=prices'
          session.phase = 'open'
          if (session.account?.cartLookup) delete session.account.cartLookup
          await saveSession(token, session)
        }
        return confirmedPath(form.get('next'))
      }
      if (action === 'add') {
        const existing = cart.items?.filter(item => item.variant_id === variantId).reduce((sum, item) => sum + item.quantity, 0) ?? 0
        if (existing + quantity! > variant!.inventory_quantity!) return '/store/cart?error=unavailable'
        // B2: a new line records the price it was added at. Adding the same variant again sends that line's own metadata, so
        // Medusa's native add merges into it (it matches variant and metadata) and the first added price is kept.
        const same = cart.items?.find(item => item.variant_id === variantId)
        const metadata = same ? same.metadata ?? undefined : addedPrice(variant!)
        await native(`carts/${session.cartId}/line-items`, { variant_id: variantId, quantity, ...(metadata && { metadata }) }, 'POST', access)
      } else {
        const lineId = String(form.get('line_id') ?? '')
        const line = cart.items?.find(item => item.id === lineId)
        if (!line) return '/store/cart?error=invalid'
        if (action === 'update') {
          const product = await getProduct(line.product_handle)
          const variant = product?.variants?.find(item => item.id === line.variant_id)
          if ((access ? !isSupplierProofProduct(product) : product?.metadata?.source !== 'direct') || !variant?.manage_inventory ||
            typeof variant.inventory_quantity !== 'number' || quantity! > variant.inventory_quantity) return '/store/cart?error=unavailable'
          await native(`carts/${session.cartId}/line-items/${line.id}`, { quantity }, 'POST', access)
        } else {
          // With the cart transfer on, the backend refuses removal from a protected cart, and its refusal reads like a lost cart.
          const transfer = process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes'
          if (transfer && cart.customer) return '/store/cart?error=remove'
          try { await native(`carts/${session.cartId}/line-items/${line.id}`, undefined, 'DELETE', access) }
          catch (error) {
            // A guest cart is protected while its transfer is under way. The cart was just read, so this 404 is that refusal.
            if (transfer && error instanceof StoreFailure && error.status === 404) return '/store/cart?error=remove'
            throw error
          }
        }
      }
      session.phase = 'open'
      if (session.account?.cartLookup) delete session.account.cartLookup
      await saveSession(token, session)
      return '/store/cart?notice=updated'
    })
    if (current.session?.account && !await browserSessionActive(token)) return respond('/store/cart?error=expired')
    return respond(result.busy ? '/store/cart?error=busy' : result.value)
  } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) return respond(signInPath('/store/cart'))
    if (error instanceof StoreFailure && error.status === 403) return respond('/store/cart?error=account')
    if (error instanceof StoreFailure && error.status === 404) return respond('/store/cart?error=expired')
    if (error instanceof StoreFailure && error.status >= 400 && error.status < 500) return respond('/store/cart?error=unavailable')
    return respond('/store/cart?error=service')
  }
}
