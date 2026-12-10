import { NextResponse, type NextRequest } from "next/server"
import { restoreAppearance } from "./appearance"
import { hasPublishedProduct } from "./app/store/catalog"
import { productUnavailable } from "./app/store/product-unavailable"

const storeRoutes = new Set(["account", "cart", "checkout", "confirmation"])
const { title, message, href, label } = productUnavailable

// On this pinned Next release a dynamic notFound() has status 404 but the
// boundary is only in the hydration payload. Answer confirmed misses before rendering.
const notFoundDocument = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${title} | Merqloom Store</title>
  <script>${restoreAppearance}</script>
  <style>
    :root { color-scheme: light dark }
    :root[data-appearance="light"] { color-scheme: light }
    :root[data-appearance="dark"] { color-scheme: dark }
    body { margin: 0; background: light-dark(#f7f3ea,#181824); color: light-dark(#191b32,#f5efe6); font: 1rem/1.5 system-ui, sans-serif }
    header { background: light-dark(#2c307b,#202143); color: #fff; padding: 1rem max(1.25rem, calc((100% - 48rem) / 2)); font-weight: 700 }
    main { max-width: 48rem; margin: 3rem auto; padding: 0 1.25rem }
    h1 { font-size: clamp(2rem, 6vw, 3rem); line-height: 1.1 }
    a { color: light-dark(#313eae,#c5c6ff); font-weight: 600 }
    a:focus-visible { outline: 3px solid currentColor; outline-offset: 4px }
  </style>
</head>
<body>
  <header>Merqloom Store</header>
  <main>
    <h1>${title}</h1>
    <p>${message}</p>
    <p><a href="${href}">${label}</a></p>
  </main>
</body>
</html>`

export async function proxy(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next()
  const handle = request.nextUrl.pathname.split("/")[2]
  const decoded = handle && tryDecode(handle)
  if (!decoded || storeRoutes.has(decoded)) return NextResponse.next()
  const exists = await hasPublishedProduct(decoded).catch(() => undefined)
  if (exists !== false) return NextResponse.next()
  return new NextResponse(request.method === "HEAD" ? null : notFoundDocument, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
  })
}

function tryDecode(handle: string) {
  try { return decodeURIComponent(handle) } catch { return undefined }
}

export const config = { matcher: "/store/:handle" }
