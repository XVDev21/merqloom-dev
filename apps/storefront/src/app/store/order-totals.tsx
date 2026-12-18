import type { StoreCurrency } from './session'
import { money } from './cart-native'
import style from './transaction.module.css'

type Props = { currency: StoreCurrency; items: number; shipping: number | string; tax: number; total: number; shippingLabel?: string }

export default function OrderTotals({ currency, items, shipping, tax, total, shippingLabel = 'Shipping' }: Props) {
  return <dl className={style.totals}>
    <div><dt>Items</dt><dd>{money(items, currency)}</dd></div>
    <div><dt>{shippingLabel}</dt><dd>{typeof shipping === 'string' ? shipping : money(shipping, currency)}</dd></div>
    <div><dt>Tax</dt><dd>{money(tax, currency)}</dd></div>
    <div><dt>Total</dt><dd>{money(total, currency)}</dd></div>
  </dl>
}
