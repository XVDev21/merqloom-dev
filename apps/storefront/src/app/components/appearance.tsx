"use client"

import { useEffect, useRef, useState } from "react"
import ActionIcon from "./action-icon"
import { appearanceStorageKey } from "../../appearance"
import styles from "./appearance.module.css"

const choices = ["System", "Light", "Dark"] as const
type Choice = typeof choices[number]
function current():Choice {
  const value = document.documentElement.dataset.appearance
  return value === "dark" ? "Dark" : value === "light" ? "Light" : "System"
}
function Icon({choice}:{choice:Choice}) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
    {choice === "System" ? <><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3m-4 0h8"/></>
      : choice === "Light" ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></>
      : <path d="M20.5 14A8.8 8.8 0 0 1 10 3a9 9 0 1 0 10.5 11Z"/>}
  </svg>
}
export function Appearance() {
  const [choice,setChoice] = useState<Choice>("System")
  const box = useRef<HTMLDetailsElement>(null)
  function close(restoreFocus=false) {
    if (!box.current?.open) return
    box.current.open = false
    if (restoreFocus) box.current.querySelector("summary")?.focus()
  }
  useEffect(()=>{
    setChoice(current())
    const sync = (event:StorageEvent) => {
      if (event.key !== appearanceStorageKey && event.key !== null) return
      document.documentElement.dataset.appearance = ["light","dark"].includes(event.newValue ?? "") ? event.newValue! : "system"
      setChoice(current())
    }
    const outside = (event:Event) => { if (event.target instanceof Node && !box.current?.contains(event.target)) close() }
    window.addEventListener("storage",sync)
    document.addEventListener("pointerdown",outside)
    document.addEventListener("focusin",outside)
    return ()=>{window.removeEventListener("storage",sync);document.removeEventListener("pointerdown",outside);document.removeEventListener("focusin",outside)}
  },[])
  return <details name="header-utilities" className={styles.control} ref={box} onKeyDown={e=>{if(e.key==="Escape"){close(true);e.stopPropagation()}}}>
    <summary aria-label={'Appearance, '+choice}><Icon choice={choice}/><span>Appearance</span><ActionIcon name="chevron"/></summary>
    <div className={styles.options} role="group" aria-label="Appearance">{choices.map(option=><button key={option} type="button" aria-pressed={choice===option} onClick={()=>{
      const value = option.toLowerCase()
      document.documentElement.dataset.appearance = value
      try { localStorage.setItem(appearanceStorageKey,value) } catch { /* Apply locally when storage is unavailable. */ }
      setChoice(option)
      close(true)
    }}><Icon choice={option}/>{option}<span aria-hidden="true">{choice===option?"✓":""}</span></button>)}</div>
  </details>
}
