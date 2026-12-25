import s from "./illustrations.module.css"

// Three small marks for the three steps. They repeat the heading beside them, so they are hidden from assistive technology.
const marks = [
  <><rect className={s.soft} x="12" y="8" width="40" height="48" rx="8"/><path className={s.ln} d="M22 24 H42 M22 33 H42 M22 42 H34"/></>,
  <><circle className={s.soft} cx="24" cy="24" r="9"/><circle className={s.soft} cx="42" cy="28" r="7"/><path className={s.soft} d="M8 52 q0 -16 16 -16 q16 0 16 16 Z"/><path className={s.ln} d="M44 40 q10 1 12 12 H46"/></>,
  <><path className={s.soft} d="M14 56 V10 H50 V56"/><path className={s.ln} d="M50 10 L36 16 V56 M8 56 H56"/><circle className={s.token} cx="31" cy="36" r="3"/></>,
]

export default function StepGlyph({index}:{index:number}) {
  return <svg className={s.glyph} viewBox="0 0 64 64" aria-hidden="true" focusable="false">{marks[index]}</svg>
}
