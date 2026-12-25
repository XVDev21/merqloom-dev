import { useId } from "react"
import s from "./illustrations.module.css"

// The hero drawing: an order card travels from your shop, through Merqloom, to a supplier.
export default function OrderRoute() {
  const id = useId()
  return <svg className={s.il} viewBox="0 0 560 360" role="img" aria-labelledby={`${id}t ${id}d`}>
    <title id={`${id}t`}>An order travels from your shop, through Merqloom, to a supplier</title>
    <desc id={`${id}d`}>Three stops joined by a dotted route: your shop on the left, Merqloom in the middle and a supplier on the right. A small order card moves along the route and each stop lights up as it arrives.</desc>
    <ellipse className={s.glow} cx="280" cy="190" rx="250" ry="150"/>
    <path className={s.route} d="M70 250 C 170 250, 190 130, 280 130 S 400 250, 490 250"/>
    <g transform="translate(15 182.5) scale(1.25)">
      <circle className={`${s.ring} ${s.r1}`} cx="44" cy="54" r="50"/>
      <path className={s.soft} d="M10 30 L18 6 H70 L78 30 Z"/><path className={s.ln} d="M10 30 q8 10 17 0 q9 10 17 0 q9 10 17 0 q9 10 17 0"/>
      <path className={s.soft} d="M16 34 V82 H72 V34"/><path className={s.ln} d="M34 82 V56 H54 V82"/>
    </g>
    <g transform="translate(225 75) scale(1.25)">
      <circle className={s.ring} cx="44" cy="44" r="50"/>
      <circle className={s.soft} cx="44" cy="44" r="38"/>
      <path className={s.ln} d="M24 62 V30 L44 46 L64 30 V62"/>
    </g>
    <g transform="translate(435 182.5) scale(1.25)">
      <circle className={`${s.ring} ${s.r3}`} cx="44" cy="54" r="50"/>
      <path className={s.soft} d="M8 26 L44 6 L80 26 V84 H8 Z"/>
      <rect className={s.ln} x="20" y="44" width="18" height="16" rx="2"/><rect className={s.ln} x="46" y="44" width="22" height="16" rx="2"/><rect className={s.ln} x="30" y="64" width="26" height="18" rx="2"/>
    </g>
    <text x="70" y="342" textAnchor="middle" className={s.lg}>Your shop</text>
    <text x="280" y="224" textAnchor="middle" className={s.lg}>Merqloom</text>
    <text x="490" y="342" textAnchor="middle" className={s.lg}>Supplier</text>
    <g className={s.travel}><g transform="translate(-16 -12)"><rect className={s.token} width="32" height="24" rx="6"/><path className={s.tokenMark} d="M8 9h16M8 15h10"/></g></g>
  </svg>
}
