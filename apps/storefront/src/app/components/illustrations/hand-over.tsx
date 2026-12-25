import { useId, type CSSProperties } from "react"
import s from "./illustrations.module.css"

const shift = { "--shift": "304px" } as CSSProperties

// The story drawing: stock, space and shipping move from your shop to the supplier's shelves, and the shop opens.
export default function HandOver() {
  const id = useId()
  return <svg className={s.il} viewBox="0 0 560 400" role="img" aria-labelledby={`${id}t ${id}d`}>
    <title id={`${id}t`}>Stock, space and shipping move from your shop to the supplier</title>
    <desc id={`${id}d`}>On the left, your shop holds three tags: Stock, Space and Shipping. The tags slide across to the shelves of the supplier on the right, and the shop sign lights up as open.</desc>
    <ellipse className={s.glow} cx="280" cy="210" rx="270" ry="170"/>
    <g transform="translate(40 110)">
      <path className={s.soft} d="M0 50 L14 8 H146 L160 50 Z"/><path className={s.ln} d="M0 50 q13 16 27 0 q13 16 27 0 q13 16 27 0 q13 16 26 0 q13 16 27 0 q13 16 26 0"/>
      <path className={s.soft} d="M10 56 V200 H150 V56"/>
      <g className={s.sign}><rect x="100" y="-34" width="60" height="26" rx="13" fill="var(--il-token)"/><text x="130" y="-16" textAnchor="middle" style={{ fill: "var(--il-token-ink)" }}>Open</text></g>
    </g>
    <g transform="translate(330 90)">
      <path className={s.soft} d="M0 40 L110 0 L220 40 V220 H0 Z"/>
      <path className={s.ln} d="M18 134 H202 M18 176 H202 M18 218 H202"/>
    </g>
    <g className={s.carry} style={shift}><rect x="68" y="190" width="104" height="30" rx="15" className={s.soft}/><text x="120" y="210" textAnchor="middle">Stock</text></g>
    <g className={`${s.carry} ${s.c2}`} style={shift}><rect x="68" y="232" width="104" height="30" rx="15" className={s.soft}/><text x="120" y="252" textAnchor="middle">Space</text></g>
    <g className={`${s.carry} ${s.c3}`} style={shift}><rect x="68" y="274" width="104" height="30" rx="15" className={s.soft}/><text x="120" y="294" textAnchor="middle">Shipping</text></g>
    <text x="120" y="346" textAnchor="middle" className={s.lg}>You</text>
    <text x="440" y="346" textAnchor="middle" className={s.lg}>Supplier</text>
  </svg>
}
