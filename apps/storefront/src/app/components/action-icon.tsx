import styles from './action-icon.module.css'

// The loom mark of the brand (brand.module.css), its five bars drawn as shapes.
const loom = 'M0 3.4 3.1 1.9l.5.5v20.4H0ZM5 3.8l3.6 3.6v7.7l-3.1-3.3v11H5ZM10.1 8.9l1.9 1.9 1.7-1.7v7.8L12 18.7l-1.9-2ZM15.1 7.7l3.6-3.6v18.7h-.2v-11l-3.4 3.6ZM20.2 2.6l.7-.7 2.9 1.3v19.6h-3.6Z'
const heart = 'M12 20s-8-4.8-8-10.6a4.3 4.3 0 0 1 8-2.3 4.3 4.3 0 0 1 8 2.3C20 15.2 12 20 12 20Z'
const wheels = <><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/></>

const pictures = {
  home: <path d={loom} transform="translate(2.4 2.4) scale(.8)" fill="currentColor" stroke="none"/>,
  account: <><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.6-4 3.6-6 7.5-6s6.9 2 7.5 6"/></>,
  cart: <><path d="M3 4h2.2l2.3 11h10.2L20 7H6.1"/>{wheels}</>,
  'add-to-cart': <><path d="M3 4h2.2l2.3 11h10.2l1.6-5.5M15.500 3v6m-3-3h6"/>{wheels}</>,
  menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
  'sign-in': <path d="M14 4h5v16h-5M4 12h10m-3.500-3.500L14 12l-3.500 3.500"/>,
  'sign-out': <path d="M10 4H5v16h5m-1-8h11m-3.500-3.500L20 12l-3.500 3.500"/>,
  'user-plus': <><circle cx="9.5" cy="8" r="4"/><path d="M2.5 20.500c.6-4 3.3-6 7-6 1.8 0 3.3.500 4.5 1.400M18 13v7m-3.500-3.500h7"/></>,
  orders: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6m-6 4h6"/>,
  shop: <path d="M4 12v8h16v-8M3 9l1.500-5h15L21 9a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM10 20v-5h4v5"/>,
  supplier: <path d="m12 3 8 4.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9"/>,
  filter: <path d="M4 5h16l-6 7.500V19l-4 1.500v-8Z"/>,
  update: <path d="m5 12.500 4.500 4.500L19 7.500"/>,
  refresh: <path d="M19.500 10A7.800 7.800 0 0 0 6 7.300M4.500 14A7.800 7.800 0 0 0 18 16.700M5.500 3.500v4.3h4.3m8.700 12.700v-4.3h-4.3"/>,
  remove: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5"/>,
  back: <path d="M19 12H5m6-6-6 6 6 6"/>,
  forward: <path d="M5 12h14m-6-6 6 6-6 6"/>,
  edit: <path d="m4 20 1-4L16 5l3 3L8 19Zm10-13 3 3"/>,
  save: <path d="M5 4h11l3 3v13H5ZM8 4v5h7V4M8 20v-6h8v6"/>,
  preview: <><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z"/><circle cx="12" cy="12" r="3"/></>,
  publish: <path d="M12 16V4M7.500 8.500 12 4l4.500 4.500M5 16v4h14v-4"/>,
  restore: <path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v4h4m4 0v4l3 2"/>,
  send: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4Z"/>,
  withdraw: <><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  setup: <><path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></>,
  heart: <path d={heart}/>,
  'heart-filled': <path d={heart} fill="currentColor"/>,
  options: <><circle cx="7" cy="7.5" r="3"/><circle cx="17" cy="7.5" r="3"/><circle cx="12" cy="17" r="3"/></>,
  chevron: <path d="m6 9 6 6 6-6"/>,
  steps: <><path d="M10 6h10m-10 6h10m-10 6h10"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></>,
  features: <path d="M4 4h6v6H4Zm10 0h6v6h-6ZM4 14h6v6H4Zm10 0h6v6h-6Z"/>,
  help: <><circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.9m0 3.2v.1"/></>,
  merchant: <path d="M4 8h16v11H4ZM9 8V5h6v3M4 13h16"/>,
  bell: <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15ZM10 21h4"/>,
  facebook: <path d="M14 21v-8h3l.5-3.5H14V7.8c0-1 .5-1.8 2-1.8h1.6V3.2A18 18 0 0 0 15 3c-2.6 0-4.3 1.6-4.3 4.4v2.1H8V13h2.7v8Z"/>,
  instagram: <><rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.5"/><path d="M16.8 7.2v.1"/></>,
  store: <path d="M5 8h14l-1 12H6ZM9 10V7a3 3 0 0 1 6 0v3"/>,
}
export type IconName = keyof typeof pictures
// A navigation link takes its picture from where it goes.
const places: Record<string, IconName> = { '/': 'home', '/start': 'steps', '/start/merchant': 'merchant', '/start/supplier': 'supplier',
  '#how-it-works': 'steps', '#features': 'features', '#questions': 'help' }

// Decoration only: the words beside it stay the control's text and name.
export default function ActionIcon(props: { name: IconName } | { to: string }) {
  const name = 'name' in props ? props.name : places[props.to]
  if (!name) return null
  return <svg className={styles.icon} data-action-icon={name} aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">{pictures[name]}</svg>
}
