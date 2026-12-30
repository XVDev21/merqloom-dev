// SETTINGS: the protected saved-cart route. Its views live in ../saved-cart.tsx, copied from the account page before
// /store/account became the shopper's settings page.
export { default } from '../saved-cart'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Saved cart | Merqloom Store', robots:{index:false, follow:false} }
