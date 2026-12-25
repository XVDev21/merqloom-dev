import { useId, type CSSProperties } from "react"
import s from "./illustrations.module.css"

const end = { "--end-y": "120px" } as CSSProperties
const lines = [76, 116, 156, 196]
const delays = ["", s.t2, s.t3, s.t4]

// An operator moves down a checklist and each line is ticked off in turn.
export default function OperatorChecklist() {
  const id = useId()
  return <svg className={s.il} viewBox="0 0 360 260" role="img" aria-labelledby={`${id}t ${id}d`}>
    <title id={`${id}t`}>An operator works through your setup, one line at a time</title>
    <desc id={`${id}d`}>A checklist of four lines. A person moves down beside it and each line is ticked off as they reach it.</desc>
    <ellipse className={s.glow} cx="180" cy="130" rx="170" ry="115"/>
    <rect className={s.soft} x="36" y="34" width="224" height="200" rx="18"/>
    <path className={s.ln} d="M60 58 H150"/>
    {lines.map((y, index) => <g key={y}>
      <rect className={s.ln} x="56" y={y - 10} width="20" height="20" rx="5"/>
      <path className={`${s.tick} ${delays[index]}`} pathLength={1} d={`M60 ${y} l5 5 l9 -10`}/>
      <path className={s.ln} d={`M94 ${y} H${index % 2 ? 200 : 232}`}/>
    </g>)}
    <g className={s.pin} style={end}>
      <circle className={s.soft} cx="304" cy="76" r="16"/>
      <path className={s.soft} d="M276 122 q0 -26 28 -26 q28 0 28 26 Z"/>
    </g>
  </svg>
}
