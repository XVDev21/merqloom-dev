import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "Merqloom | Storefront to fulfillment",
  description: "Explore a sample store and follow a demo order from checkout to fulfillment.",
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
