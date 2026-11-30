async page => {
  const url = "http://127.0.0.1:18002"
  await page.setViewportSize({width:390, height:844})
  await page.goto(url)
  await page.getByRole("link", { name: "Explore the store" }).first().click({noWaitAfter:true})
  await page.getByRole("status").filter({hasText:"Loading the store…"}).waitFor()
  await page.getByRole("heading", { name: "The catalog is empty" }).waitFor()
  await page.getByRole("link", { name: "Reload catalog" }).click()
  await page.getByRole("heading", { name: "The catalog is empty" }).waitFor()

  await page.goto(url + "/store?q=desk")
  await page.getByRole("heading", { name: "The Store is temporarily unavailable" }).waitFor()
  await page.screenshot({path:"docs/verification/screens/ux002-browse/state-failure-390.jpg",type:"jpeg",quality:72,fullPage:true})
  await page.getByRole("link", { name: "Retry catalog" }).click()
  await page.getByRole("heading", { name: "No products match" }).waitFor()
  if (new URL(page.url()).searchParams.get("q") !== "desk") throw new Error("Retry lost the query")

  await page.goto(url + "/store/desk-tray?variant=variant_test")
  await page.getByRole("heading", { name: "Product details are temporarily unavailable" }).waitFor()
  const retry = page.getByRole("link", { name: "Retry product" })
  if (await retry.getAttribute("href") !== "/store/desk-tray?variant=variant_test") throw new Error("Retry lost the variant")
  await retry.click()
  await page.getByRole("heading", { name: "Product details are temporarily unavailable" }).waitFor()

  await page.request.get("http://127.0.0.1:19002/test/price-state?down=1")
  await page.goto(url + "/store?q=desk")
  await page.getByRole("link", {name:"Desk tray", exact:true}).waitFor()
  await page.getByText("Price unavailable", {exact:true}).waitFor()
  const retryPrices = page.getByRole("link", {name:"Retry prices"})
  await retryPrices.waitFor({timeout:2500})
  await page.screenshot({path:"docs/verification/screens/ux002-browse/state-price-unavailable-390.jpg",type:"jpeg",quality:72,fullPage:true})
  if (await retryPrices.getAttribute("href") !== "/store?q=desk") throw new Error("Price retry lost the query")
  await page.request.get("http://127.0.0.1:19002/test/price-state?down=0")
  await retryPrices.click()
  await page.getByText(/PHP\s450\.00/).waitFor()

  await page.request.get("http://127.0.0.1:19002/test/price-state?partial=1")
  await page.goto(url + "/store?q=desk")
  await page.getByText("Price unavailable", {exact:true}).waitFor()
  if (await page.getByText(/PHP\s450\.00/).count()) throw new Error("Partial variant prices were presented as a complete range")
  await page.request.get("http://127.0.0.1:19002/test/price-state?partial=0")
  await page.getByRole("link", {name:"Retry prices"}).click()
  await page.getByText(/PHP\s450\.00/).waitFor()

  for (const [amount, stock] of [[450, 12], [520, 1]]) {
    await page.request.get(`http://127.0.0.1:19002/test/product-state?amount=${amount}&stock=${stock}`)
    const product = await page.request.get(url + "/store/desk-tray")
    const html = await product.text()
    if (!html.includes("<title>Desk tray | Merqloom Store</title>") || !html.includes(`${amount}.00`) || !html.includes(`${stock} in stock`)) {
      throw new Error("Product metadata or fresh price missing")
    }
    const counts = await (await page.request.get("http://127.0.0.1:19002/test/counts")).json()
    if (counts.regions !== 1 || counts.products !== 1) throw new Error("Product rendering repeated backend reads")
  }
  return "Loading, empty, temporary failures, partial price recovery and fresh product metadata passed"
}
