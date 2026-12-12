import type { Metadata } from "next"
import { restoreAppearance } from "../appearance"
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
  return <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: restoreAppearance }} /></head><body>{children}</body></html>
}
