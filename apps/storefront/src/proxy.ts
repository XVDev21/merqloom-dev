import { NextResponse, type NextRequest } from "next/server"
import { chapters } from "./app/help/chapters"
import { accountPath, appOrigin, handleBuyerAuth } from "./app/store/account/auth0"
import { originRoute, shopperOriginRewrite } from "./app/store/account/shopper-origin"
import { recoveryPath, recoveryRedirect } from "./app/store/account/shopper-recovery"
import { handleMerchantAuth, merchantAuthPath, refuseDisabledGoogleSession } from "./app/(merchant)/google-auth"
import { restoreAppearance } from "./appearance"
import { hasPublishedProduct } from "./app/store/catalog"
import { productUnavailable } from "./app/store/product-unavailable"

const storeRoutes = new Set(["account", "cart", "checkout", "confirmation", "support"])
const guidePaths = new Set(chapters.map(chapter => chapter.slug ? "/help/" + chapter.slug : "/help"))

// On this pinned Next release a dynamic notFound() has status 404 but the
// boundary is only in the hydration payload. Answer confirmed misses before rendering.
function missingPage(request: NextRequest, area: string, { title, message, href, label }: typeof productUnavailable) {
  const document = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${title} | ${area}</title>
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
  <header>${area}</header>
  <main>
    <h1>${title}</h1>
    <p>${message}</p>
    <p><a href="${href}">${label}</a></p>
  </main>
</body>
</html>`
  return new NextResponse(request.method === "HEAD" ? null : document, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
  })
}

export async function proxy(request: NextRequest) {
  // The move's handler decides for itself (a one-use pass it consumes); the proxy only lets it through. Next runs the proxy
  // again for its own rewrite to this path.
  if (request.nextUrl.pathname === originRoute) return NextResponse.next()
  const base = appOrigin()
  // AUTH-01: a fresh shopper at a loopback alias is handed to app/shopper-redirect, which moves it to the configured address; one that holds store state there is told why
  // its sign-in cannot work at the alias instead.
  const moved = await shopperOriginRewrite(request, base) ?? recoveryRedirect(request, base)
  if (moved) return moved
  if (request.nextUrl.pathname === recoveryPath) {
    const response = NextResponse.next()
    response.headers.set("Cache-Control", "private, no-store")
    return response
  }
  if (!routed(request.nextUrl.pathname)) return NextResponse.next()
  if (request.nextUrl.pathname.startsWith("/onboarding")) {
    const enabled = process.env.MERQLOOM_BOOTSTRAP_PROFILE === "commercial"
      && process.env.MERQLOOM_C2_SETUP_PROOF === "yes" && process.env.MERQLOOM_C2_PRESENTATION_PROOF === "yes"
    const path = request.nextUrl.pathname
    const publication = path.startsWith("/onboarding/publish")
    const closed = publication && (process.env.MERQLOOM_C2_PUBLICATION_PROOF !== "yes"
      || !/^\/onboarding\/publish(?:\/versions(?:\/[1-9]\d{0,9})?)?$/.test(path)
      || !["GET", "HEAD", "POST"].includes(request.method))
    // C3: the quote page has its own proof switch and exactly one path. Signed out, the page itself redirects to /sign-in.
    const quote = path === "/onboarding/quote" || path.startsWith("/onboarding/quote/")
    const quoteClosed = quote && (process.env.MERQLOOM_BOOTSTRAP_PROFILE !== "commercial" || process.env.MERQLOOM_C3_QUOTE_PROOF !== "yes"
      || path !== "/onboarding/quote" || !["GET", "HEAD", "POST"].includes(request.method))
    const refused = request.method === "GET" ? await refuseDisabledGoogleSession(request) : null
    if (refused) return refused
    const response = closed || quoteClosed || (!enabled && !quote && path.startsWith("/onboarding/"))
      ? new NextResponse(null, { status: 404 }) : NextResponse.next()
    response.headers.set("Cache-Control", "private, no-store")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
    response.headers.set("Referrer-Policy", "same-origin")
    return response
  }
  if (request.nextUrl.pathname.startsWith(accountPath + "/auth/")) return handleBuyerAuth(request)
  if (request.nextUrl.pathname === merchantAuthPath || request.nextUrl.pathname.startsWith(merchantAuthPath + "/")) {
    return handleMerchantAuth(request)
  }
  if (request.nextUrl.pathname === accountPath) {
    const response = NextResponse.next()
    response.headers.set("Cache-Control", "private, no-store")
    return response
  }
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next()
  const path = request.nextUrl.pathname.replace(/\/$/, "")
  if (path === "/help" || path.startsWith("/help/")) {
    if (guidePaths.has(path)) return NextResponse.next()
    return missingPage(request, "Merqloom Help", {
      title: "Guide not found", message: "Choose a merchant or buyer chapter in the help center.",
      href: "/help", label: "Browse the help center",
    })
  }
  const handle = request.nextUrl.pathname.split("/")[2]
  const decoded = handle && tryDecode(handle)
  if (!decoded || storeRoutes.has(decoded)) return NextResponse.next()
  const exists = await hasPublishedProduct(decoded).catch(() => undefined)
  if (exists !== false) return NextResponse.next()
  return missingPage(request, "Merqloom Store", productUnavailable)
}

function tryDecode(handle: string) {
  try { return decodeURIComponent(handle) } catch { return undefined }
}

// The paths this proxy handled before AUTH-01. "/store" and "/store/:path*" are matched only so a fresh shopper at a loopback
// alias reaches the configured address (shopper-origin.ts), and "/shopper-redirect" as proven for the handler's pass (it passes
// straight through); any other new path passes through untouched.
const routes = [/^\/onboarding(?:\/|$)/, /^\/store\/[^/]+$/, /^\/help(?:\/|$)/, /^\/store\/account\/auth\//, /^\/merchant-auth(?:\/|$)/]
const routed = (path: string) => routes.some(route => route.test(path))

export const config = { matcher: ["/shopper-redirect", "/onboarding/:path*", "/store", "/store/:path*", "/help/:path*", "/merchant-auth", "/merchant-auth/:path*"] }
