import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "Merqloom | Storefront to fulfillment",
  description: "Explore the store and follow an order from checkout to fulfillment.",
  icons: { shortcut: "/favicon.ico", icon: [
    { url: "/brand/mark-192.png", sizes: "192x192", type: "image/png" },
    { url: "/brand/mark-512.png", sizes: "512x512", type: "image/png" },
  ] },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html:
    "try{var a=localStorage.getItem('merqloom-appearance');if(a==='dark'||a==='light')document.documentElement.dataset.appearance=a}catch{}"
  }} /></head><body>{children}</body></html>
}
