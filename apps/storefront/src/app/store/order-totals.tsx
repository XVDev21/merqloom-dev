import { money } from './cart-native'
import style from './transaction.module.css'

type Props = { items: number; shipping: number | string; tax: number; total: number; shippingLabel?: string }

export default function OrderTotals({ items, shipping, tax, total, shippingLabel = 'Shipping' }: Props) {
  return <dl className={style.totals}>
    <div><dt>Items</dt><dd>{money(items)}</dd></div>
    <div><dt>{shippingLabel}</dt><dd>{typeof shipping === 'string' ? shipping : money(shipping)}</dd></div>
    <div><dt>Tax</dt><dd>{money(tax)}</dd></div>
    <div><dt>Total</dt><dd>{money(total)}</dd></div>
  </dl>
}
