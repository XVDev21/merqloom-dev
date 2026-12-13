"use client"

import { useRef, useState } from "react"
import styles from "../studio.module.css"

const reviews = [
  { name: "Mara Santos", role: "Shop owner", initials: "MS", id: "mara", quote: "Two trays, two finishes. Seeing Walnut on the order tells me exactly which one to pack." },
  { name: "Eli Rivera", role: "Shopper", initials: "ER", id: "eli", quote: "I shared the Natural finish. My partner opened the same tray and saw the price I was looking at." },
  { name: "Nina Flores", role: "New merchant", initials: "NF", id: "nina", quote: "I came back after assignment, found my saved shop name and went straight to Products." },
]

export default function ShopPerspectives() {
  const positions = useRef<HTMLDivElement>(null)
  const [announcement,setAnnouncement] = useState("")

  function turn(direction: -1 | 1) {
    const radios = Array.from(positions.current?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? [])
    const selected = radios.findIndex(radio=>radio.checked)
    if (selected < 0) return
    const next = radios[(selected + direction + radios.length) % radios.length]
    next.click()
    setAnnouncement(next.getAttribute("aria-label") ?? "")
  }

  return <fieldset className={styles.reviewDeck}>
    <legend>Illustrative shop conversations</legend>
    <div className={styles.reviewWindow}>
      <div className={styles.reviewTrack} id="shop-perspective-track">
        {reviews.map(review=><figure key={review.id} id={'story-'+review.id} className={styles.testimonial}>
          <blockquote>“{review.quote}”</blockquote>
          <figcaption><span className={styles.chatAvatar} aria-hidden="true">{review.initials}</span><div><strong>{review.name}</strong><span>{review.role} · Illustrative composite</span></div></figcaption>
        </figure>)}
      </div>
    </div>
    <div className={styles.reviewControls}>
      <div ref={positions} className={styles.reviewPositions}>
        {reviews.map((review,index) => <label key={review.id} className={styles.reviewTab}>
          <input className={styles.reviewRadio} value={index+1} name="shop-review" type="radio" defaultChecked={index === 0}
            aria-controls={'story-'+review.id} aria-label={`Perspective ${index+1} of ${reviews.length}, ${review.name}`}/>
          <span aria-hidden="true">{index+1}</span>
        </label>)}
      </div>
      <div className={styles.reviewSequence}>
        <button type="button" onClick={()=>turn(-1)} aria-controls="shop-perspective-track"><span aria-hidden="true">←</span> Previous</button>
        <button type="button" onClick={()=>turn(1)} aria-controls="shop-perspective-track">Next <span aria-hidden="true">→</span></button>
      </div>
      <span className="sr-only" role="status">{announcement}</span>
    </div>
  </fieldset>
}
