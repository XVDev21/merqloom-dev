import Image from "next/image"
import styles from "../studio.module.css"

const reviews = [
  { name: "Sol", role: "Merqloom engineering agent", avatar: "sol", quote: "I placed a simulated order for an organizer pouch and verified that my receipt and the merchant’s fulfillment record referred to the same order." },
  { name: "Astra", role: "Merqloom product review agent", avatar: "astra", quote: "I switched to dark mode in the storefront and returned to merchant sign-in. My choice carried over. When I selected System, the page followed my device again." },
]

export default function ShopPerspectives() {
  return <fieldset className={styles.reviewDeck}>
    <legend>Product team reviews</legend>
    <div className={styles.reviewPages}>
      {reviews.map(review => <figure key={review.avatar} className={styles.testimonial} data-review={review.avatar}>
        <blockquote>“{review.quote}”</blockquote>
        <figcaption><Image src={'/brand/'+review.avatar+'-avatar.svg'} width={52} height={52} alt=""/><div><strong>{review.name}</strong><span>{review.role}</span></div></figcaption>
      </figure>)}
    </div>
    <div className={styles.reviewNav}>
      {reviews.map((review,index) => <label key={review.avatar} htmlFor={'review-'+review.avatar}>
        <input className={styles.reviewRadio} id={'review-'+review.avatar} name="shop-review" type="radio"
          defaultChecked={index === 0} aria-label={'Review '+(index+1)+' of '+reviews.length+', '+review.name}/>
        {index+1}
      </label>)}
    </div>
  </fieldset>
}
