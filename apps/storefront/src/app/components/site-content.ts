// Shared words and destinations for the landing page and the start-selling pages. One label and one destination for the primary action.
export type Question = { question:string; answer:string; href?:string; label?:string }

// SESSION + TOAST v1: `elsewhere` is another actor's home (a shopper or supplier-proof buyer signed in, no merchant). That visitor is
// never offered the merchant sign-up; the action leads back to their own side instead.
export function siteAction(signedIn:boolean, quote:boolean, elsewhere?:string | null) {
  if (!signedIn && elsewhere) return { destination:elsewhere, action:elsewhere === "/store/cart" ? "Go to your cart" : "Go to your account" }
  const destination = quote ? (signedIn ? "/onboarding/quote" : "/sign-in?mode=create") : (signedIn ? "/onboarding" : "/sign-in?mode=create")
  const action = quote ? "Request a quote" : signedIn ? "Resume shop setup" : "Start your shop"
  return { destination, action }
}

export function setupSteps(quote:boolean) {
  return [
    { title:"Tell us about your shop", copy: quote ? "Sign in, then request a quote. An operator reviews your request." : "Create a merchant account with an email you can return to. Sign in later to check the same application." },
    { title:"An operator sets it up with you", copy:"An operator talks through your shop and what you want to sell, then assigns your store." },
    { title:"Preview privately, then publish", copy:"Name your shop, add products in Admin with your separately authorized Admin account and preview it privately before you publish." },
  ]
}

export const features = [
  { title:"Assisted setup", copy:"An operator connects your account to a store and sets it up with you." },
  { title:"Products and stock in Admin", copy:"Manage your catalog and stock in Admin with your own authorized account." },
  { title:"Supplier stock kept apart", copy:"Stock your supplier holds is a separate record from stock you hold yourself." },
  { title:"A private preview", copy:"See your shop as shoppers will, before you publish it." },
]

export const trust = [
  { title:"Separate sign-ins", copy:"Shoppers, merchants and operators each sign in to their own account." },
  { title:"Orders belong to accounts", copy:"An order belongs to the account that placed it, never to an email address." },
  { title:"You preview first", copy:"You see your shop privately before you publish it." },
  { title:"An operator assigns every store", copy:"A person reviews your shop with you before your store is assigned." },
]

export const questions:Question[] = [
  { question:"What happens after I create an account?", answer:"You return to setup with the same merchant sign-in. An operator assigns your store before you name your shop and open your workspace.", href:"/help", label:"Read the setup guide" },
  { question:"Do I need to hold stock?", answer:"No. Stock your supplier holds is kept as a separate supplier stock record. Stock you hold yourself is yours to count and ship.", href:"/help/stock-and-orders", label:"Read about stock and orders" },
  { question:"Who ships an order?", answer:"Whoever holds the stock: you for your own, your supplier for theirs. Merqloom keeps the order and its status in one place." },
  { question:"Does saving a shop name publish my store?", answer:"Saving updates only the name in your private workspace. To view and manage the catalog, open Products and sign in with your authorized Admin account." },
  { question:"Is my shop separate from other shops?", answer:"Yes. Each shop is its own deployment with its own accounts: shoppers, merchants and operators sign in separately." },
]
export const commitment:Question = { question:"Is a quote request a commitment?", answer:"A quote request doesn’t assign a store, publish anything, take payment or create a commitment." }

export type NavKind = "landing" | "site"
export function navItems(kind:NavKind) {
  return kind === "landing"
    ? [{ href:"#how-it-works", label:"How it works" }, { href:"#features", label:"Features" }, { href:"#questions", label:"Questions" }]
    : [{ href:"/start", label:"How it works" }, { href:"/start/merchant", label:"Merchants" }, { href:"/start/supplier", label:"Suppliers" }]
}
