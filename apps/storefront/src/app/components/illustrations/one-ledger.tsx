import { useId, type CSSProperties } from "react"
import s from "./illustrations.module.css"

const from = (x:number, y:number) => ({ "--from-x": `${x}px`, "--from-y": `${y}px` }) as CSSProperties
const rows = [
  { y: 80, from: from(-90, 0), cls: s.card },
  { y: 126, from: from(90, -50), cls: `${s.card} ${s.a2}` },
  { y: 172, from: from(-70, 60), cls: `${s.card} ${s.a3}` },
]

// Three orders arrive, one after another, and settle into a single list.
export default function OneLedger() {
  const id = useId()
  return <svg className={s.il} viewBox="0 0 360 260" role="img" aria-labelledby={`${id}t ${id}d`}>
    <title id={`${id}t`}>Three orders arrive and settle into one list</title>
    <desc id={`${id}d`}>A single list holds three orders. They arrive one after another from different sides, and each line gets a tick when it lands.</desc>
    <ellipse className={s.glow} cx="180" cy="130" rx="170" ry="115"/>
    <rect className={s.ln} x="76" y="34" width="208" height="196" rx="18"/>
    <path className={s.ln} d="M100 58 H190"/>
    {rows.map((row, index) => <g key={row.y} className={row.cls} style={row.from}>
      <rect className={s.soft} x="96" y={row.y} width="168" height="36" rx="10"/>
      <path className={s.ln} d={`M142 ${row.y + 13} H236 M142 ${row.y + 24} H202`}/>
      <path className={`${s.tick} ${index === 1 ? s.t2 : index === 2 ? s.t3 : ""}`} pathLength={1} d={`M108 ${row.y + 18} l6 6 l11 -12`}/>
    </g>)}
  </svg>
}
