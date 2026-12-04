// A loopback-only fake Store API for isolated production UI state checks.
import { createServer } from "node:http"
import { setTimeout } from "node:timers/promises"

let failNextProductRequest = true
let priceScenario = false
let regionDown = false
let pricePartial = false
let productScenario = false
let productStock = 12
let productAmount = 450
let probeState
let productHidden = false
let counts = { regions:0, products:0 }
createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1")
  await setTimeout(550)

  if (url.pathname === "/test/price-state") {
    priceScenario = true
    regionDown = url.searchParams.get("down") === "1"
    pricePartial = url.searchParams.get("partial") === "1"
    response.writeHead(204).end()
  } else if (url.pathname === "/test/product-state") {
    productScenario = true
    regionDown = false
    productAmount = url.searchParams.get("amount") === "520" ? 520 : 450
    productStock = url.searchParams.get("stock") === "1" ? 1 : 12
    probeState = url.searchParams.get("probe")
    productHidden = url.searchParams.get("hidden") === "1"
    counts = { regions:0, products:0 }
    response.writeHead(204).end()
  } else if (url.pathname === "/test/counts") {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(counts))
  } else if (url.pathname === "/store/collections") {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ collections: [] }))
  } else if (url.pathname === "/store/regions") {
    counts.regions++
    response.writeHead(regionDown ? 503 : 200, { "content-type": "application/json" })
    response.end(JSON.stringify(regionDown ? { message: "Synthetic outage" } : { regions: [{ id: "reg_test", currency_code: "php", countries: [{ iso_2: "ph" }] }] }))
  } else if (url.pathname === "/store/products") {
    counts.products++
    if (url.searchParams.get("fields") === "handle" && probeState) {
      if (probeState === "timeout") await setTimeout(5500)
      if (probeState === "down") return response.writeHead(503).end()
      if (probeState === "malformed") return response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ products: [{}] }))
      if (probeState === "inconsistent") return response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ products: [], count: 1 }))
    }
    const fail = (url.searchParams.has("handle") && !productScenario) || (url.searchParams.has("q") && failNextProductRequest)
    if (url.searchParams.has("q")) failNextProductRequest = false
    response.writeHead(fail ? 503 : 200, { "content-type": "application/json" })
    const variant = {id:"variant_test", sku:"MQ-DIRECT-TRAY", title:"Natural", manage_inventory:true,
      inventory_quantity:productStock, calculated_price:{currency_code:"php", calculated_amount:productAmount}}
    const product = { id:"prod_test", title:"Desk tray", handle:"desk-tray", metadata:{source:"direct"},
      variants:regionDown ? [] : pricePartial ? [variant, {id:"variant_unpriced", title:"Walnut"}] : [variant] }
    const handle = url.searchParams.get("handle")
    const hasProduct = (priceScenario || productScenario) && !productHidden && (!handle || handle === product.handle)
    response.end(JSON.stringify(fail ? { message: "Synthetic outage" } : { products:hasProduct ? [product] : [], count:hasProduct ? 1 : 0 }))
  } else {
    response.writeHead(404).end()
  }
}).listen(19002, "127.0.0.1")
