import { money } from './cart-native'
import { CartThumbnail } from './product-image'
import view from './transaction.module.css'

type Line = { title: string; variant: string; quantity: number; total: number; sku?: string | null }

export default function ReceiptLines({ items }: { items: Line[] }) {
  return <ul className={view.receiptLines}>{items.map((item, index) =>
    <li key={index}>
      <CartThumbnail sku={item.sku} />
      <span><strong>{item.title}</strong><small>{item.variant} × {item.quantity}</small></span>
      <b>{money(item.total)}</b>
    </li>
  )}</ul>
}
