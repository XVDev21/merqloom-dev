import Image from "next/image"
import styles from "./store.module.css"

const trayNatural = { file: "tray-natural", alt: "Illustration of a pale birch desk tray with a shallow raised rim" }
const trayWalnut = { file: "tray-walnut", alt: "Illustration of a dark Walnut-finish desk tray with a shallow raised rim" }
const pouch = { file: "pouch-natural", alt: "Illustration of a natural canvas organizer pouch with a zip closure" }
const cable = { file: "cable-keeper", alt: "Product render of a natural ash cable keeper with three grooves" }
const mat = { file: "felt-desk-mat", alt: "Product render of a charcoal felt desk mat" }
const pen = { file: "pen-rest", alt: "Product render of a Walnut-finish birch pen rest with a long groove" }
const riser = { file: "monitor-riser", alt: "Product render of a natural birch monitor riser with two supports" }

const catalogMedia = new Map([
  ["desk-tray", trayNatural],
  ["organizer-pouch", pouch],
  ["cable-keeper", cable],
  ["felt-desk-mat", mat],
  ["pen-rest", pen],
  ["monitor-riser", riser],
])
const variantMedia = new Map([
  ["MQ-DIRECT-TRAY", trayNatural],
  ["MQ-DIRECT-TRAY-WALNUT", trayWalnut],
  ["MQ-SUPPLIER-POUCH", pouch],
  ["MQ-UX003-CABLE-KEEPER", cable],
  ["MQ-UX003-DESK-MAT", mat],
  ["MQ-UX003-PEN-REST", pen],
  ["MQ-UX003-MONITOR-RISER", riser],
])

export function CartThumbnail({ sku }: { sku?: string | null }) {
  const media = variantMedia.get(sku ?? "")
  if (!media) return null
  return <Image src={`/catalog/${media.file}.webp`} width={144} height={108} alt="" />
}

export default function ProductImage({ handle, sku, detail = false, eager = false }: {
  handle: string; sku?: string | null; detail?: boolean; eager?: boolean
}) {
  const media = detail ? variantMedia.get(sku ?? "") : catalogMedia.get(handle)
  if (!media) return <div className={styles.imagePlaceholder}>No product illustration</div>

  return <Image
    className={styles.image}
    src={`/catalog/${media.file}.webp`}
    alt={media.alt}
    width={960}
    height={720}
    sizes={detail ? "(max-width: 650px) 95vw, (max-width: 1200px) 47vw, 620px" : "(max-width: 650px) 46vw, (max-width: 1200px) 47vw, 620px"}
    loading={detail || eager ? "eager" : "lazy"}
    fetchPriority={eager ? "high" : undefined}
  />
}
