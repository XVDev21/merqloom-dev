import { NextRequest } from 'next/server'
import { readCappedForm } from '../../body-limit'
import { getProduct, isSupplierProofProduct } from '../../catalog'
import { buyerForCart, getSessionCart, signInPath } from '../../buyer-session'
import { checkoutCurrency, completeCart, prepareCart, StoreFailure, supplierAvailable, type Address, type BuyerAccess, type Cart } from '../../cart-native'
import { privateResponse, redirectForm, sameOrigin } from '../../form-security'
import { browserSessionActive, readSession, saveSession, withSessionLock, type StoreCurrency } from '../../session'
import { isSimulationCheckout } from '../../checkout-mode'
import { accountReviewPath } from '../../account/review-path'
import { checkoutInput, invalidFields } from '../validation'
import { priceGate } from '../../cart/price-change'

// B2: a line whose price changed since the buyer agreed to it goes back to the cart to be confirmed first; it never reaches
// payment at a price the buyer was not shown. A product that can't be read fails closed (error=unavailable).
function repriced(cart: Cart) {
  return priceGate(cart, getProduct)
}

async function available(cart: Cart, access?: BuyerAccess) {
  if (!cart.items?.length || cart.completed_at) return false
  for (const line of cart.items) {
    const product = await getProduct(line.product_handle)
    const variant = product?.variants?.find(item => item.id === line.variant_id)
    if ((access ? !isSupplierProofProduct(product) : product?.metadata?.source !== 'direct') || !variant?.manage_inventory ||
      typeof variant.inventory_quantity !== 'number' || variant.inventory_quantity < line.quantity) return false
    if (access && !await supplierAvailable(access.publishableKey, line.variant_id, line.quantity)) return false
  }
  return true
}
function paymentMatches(cart: Cart, currency: StoreCurrency) {
  const collection = cart.payment_collection
  return cart.currency_code === currency && collection?.currency_code === currency && collection.amount === cart.total &&
    collection.payment_sessions?.some(session => session.provider_id === 'pp_system_default' &&
      session.currency_code === currency && session.amount === cart.total &&
      ['pending', 'requires_more', 'authorized', 'captured', 'pending_authorization'].includes(session.status))
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return privateResponse(403, 'Forbidden')
  if (!isSimulationCheckout()) return redirectForm(request, await accountReviewPath())
  const redirect = (path: string) => redirectForm(request, path)
  try {
    const form = await readCappedForm(request)
    if (!form) return privateResponse(413, 'Payload Too Large')
    const action = form.get('action')
    const current = await readSession()
    if (!current.token || !current.session?.cartId) return redirect('/store/cart?error=expired')
    const token = current.token
    const result = await withSessionLock(token, async () => {
      const { session } = await readSession()
      if (!session?.cartId) return '/store/cart?error=expired'
      // F4: an unconfirmed guest pointer (kept while a saved-cart lookup is unavailable) is not checked out.
      if (session.account?.adopted || session.account?.retrieved || (session.cartId && session.account?.cartLookup && !session.supplierBuyerId)) {
        return '/store/account/saved-cart'
      }
      const buyer = await buyerForCart(session)
      const access = buyer?.access
      const currency = checkoutCurrency(access)
      if (session.phase === 'complete') return '/store/confirmation'
      if (action === 'prepare') {
        if (session.phase === 'completing') return '/store/checkout?error=uncertain'
        // Editing invalidates the previous review even if validation or preparation fails.
        session.phase = 'open'
        delete session.reviewed
        await saveSession(token, session)
        const input = {...checkoutInput(form), ...(buyer && {email:buyer.customer.email})}
        const invalid = invalidFields(input)
        if (invalid.length) return `/store/checkout?invalid=${invalid.join(',')}`
        const cart = await getSessionCart(session, access)
        if (cart.currency_code !== currency) return '/store/checkout?error=payment'
        if (!await available(cart, access)) return '/store/cart?error=unavailable'
        const gate = await repriced(cart)
        if (gate) return gate
        const address: Address = { first_name: input.first_name, last_name: input.last_name, address_1: input.address_1, city: input.city, postal_code: input.postal_code, country_code: 'ph' }
        const prepared = await prepareCart(session.cartId, input.email, address, access)
        if (!paymentMatches(prepared, currency)) return '/store/checkout?error=payment'
        session.reviewed = { currency, total: prepared.total }
        session.phase = 'ready'
        await saveSession(token, session)
        return '/store/checkout?review=1'
      }
      if (action !== 'complete' || !['ready', 'completing'].includes(session.phase)) return '/store/checkout?error=invalid'
      const alreadyUncertain = session.phase === 'completing'
      if (session.phase === 'ready') {
        const cart = await getSessionCart(session, access)
        if (!await available(cart, access)) { session.phase = 'open'; await saveSession(token, session); return '/store/cart?error=unavailable' }
        const gate = await repriced(cart)
        if (gate) { session.phase = 'open'; await saveSession(token, session); return gate }
        if (!paymentMatches(cart, currency) || session.reviewed?.currency !== currency || session.reviewed.total !== cart.total) { session.phase = 'open'; await saveSession(token, session); return '/store/checkout?error=payment' }
        // Persist before the network call: a lost response must never unlock cart mutation.
        session.phase = 'completing'
        await saveSession(token, session)
      }
      if (session.account && !await browserSessionActive(token)) return '/store/cart?error=expired'
      if (session.reviewed && session.reviewed.currency !== currency) return '/store/checkout?error=uncertain'
      try {
        const order = await completeCart(session.cartId, session.reviewed?.currency ?? currency, access)
        if (!order) {
          if (alreadyUncertain || access) return '/store/checkout?error=uncertain'
          session.phase = 'open'; await saveSession(token, session); return '/store/checkout?error=declined'
        }
        if (session.reviewed && order.total !== session.reviewed.total) return '/store/checkout?error=uncertain'
        session.phase = 'complete'
        session.order = order
        await saveSession(token, session)
        return '/store/confirmation'
      } catch (error) {
        // A neutral authorization denial can mean the services are on different credentials.
        if (!access && !alreadyUncertain && error instanceof StoreFailure && error.status >= 400 && error.status < 500 && error.status !== 404 && error.status !== 409) {
          session.phase = 'open'
          await saveSession(token, session)
          return '/store/checkout?error=declined'
        }
        return '/store/checkout?error=uncertain'
      }
    })
    if (current.session.account && !await browserSessionActive(token)) return redirect('/store/cart?error=expired')
    return redirect(result.busy ? '/store/checkout?error=busy' : result.value)
  } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) return redirect(signInPath('/store/checkout'))
    if (error instanceof StoreFailure && error.status === 403) return redirect('/store/account/saved-cart')
    if (error instanceof StoreFailure && error.status === 404) return redirect('/store/cart?error=expired')
    return redirect('/store/checkout?error=service')
  }
}
