import styles from "../studio.module.css"

const reviews = [
  { name: "Mara Santos", role: "Shop owner", initials: "MS", id: "mara", quote: "Two trays, two finishes. Seeing Walnut on the order tells me exactly which one to pack." },
  { name: "Eli Rivera", role: "Shopper", initials: "ER", id: "eli", quote: "I sent my partner the Natural finish. The link opened on the same tray I was looking at, right down to the price." },
]

export default function ShopPerspectives() {
  return <fieldset className={styles.reviewDeck}>
    <legend>Sample shop conversations</legend>
    <div className={styles.reviewPages}>
      {reviews.map(review => <figure key={review.id} className={styles.testimonial} data-review={review.id}>
        <blockquote>“{review.quote}”</blockquote>
        <figcaption><span className={styles.chatAvatar} aria-hidden="true">{review.initials}</span><div><strong>{review.name}</strong><span>{review.role} · Illustrative composite</span></div></figcaption>
      </figure>)}
    </div>
    <div className={styles.reviewNav}>
      {reviews.map((review,index) => <label key={review.id} htmlFor={'review-'+review.id}>
        <input className={styles.reviewRadio} id={'review-'+review.id} name="shop-review" type="radio"
          defaultChecked={index === 0} aria-label={'Review '+(index+1)+' of '+reviews.length+', '+review.name}/>
        {index+1}
      </label>)}
    </div>
  </fieldset>
}
