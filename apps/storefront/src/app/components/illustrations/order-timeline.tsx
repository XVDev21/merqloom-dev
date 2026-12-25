import { useId, type CSSProperties } from "react"
import s from "./illustrations.module.css"

const end = { "--end-x": "260px" } as CSSProperties

// An order's status moves from stop to stop.
export default function OrderTimeline() {
  const id = useId()
  return <svg className={s.il} viewBox="0 0 360 200" role="img" aria-labelledby={`${id}t ${id}d`}>
    <title id={`${id}t`}>An order’s status moves from placed, to confirmed, to shipped</title>
    <desc id={`${id}d`}>A line with three stops: Placed, Confirmed and Shipped. A marker moves along it from the first stop to the last.</desc>
    <ellipse className={s.glow} cx="180" cy="100" rx="170" ry="85"/>
    <path className={s.ln} d="M50 90 H310"/>
    {[50, 180, 310].map(x => <circle key={x} className={s.soft} cx={x} cy="90" r="13"/>)}
    <g className={s.marker} style={end}><circle className={s.token} cx="50" cy="90" r="8"/></g>
    <text x="50" y="140" textAnchor="middle" className={s.lg}>Placed</text>
    <text x="180" y="140" textAnchor="middle" className={s.lg}>Confirmed</text>
    <text x="310" y="140" textAnchor="middle" className={s.lg}>Shipped</text>
  </svg>
}
