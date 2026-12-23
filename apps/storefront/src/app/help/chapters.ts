export const chapters = [
  {
    slug: "", audience: "Merchants", title: "Getting started",
    intro: "Create a merchant account and understand what happens before your shop is assigned.",
    answers: [
      ["Where do I begin?", "Select Start your shop on the Platform and register with your email. Save those sign-in details so you can return to the same application."],
      ["What happens after registration?", "Your account takes you to setup. An operator assigns your store before you can manage products and orders."],
      ["How do I return to setup?", "Use Merchant sign-in on the Platform. Once signed in, choose Resume shop setup. The Store link takes you to the shopping experience."],
    ],
    action: "Go to merchant setup", href: "/sign-in?mode=create",
  },
  {
    slug: "stock-and-orders", audience: "Merchants", title: "Stock and orders",
    intro: "Understand which inventory belongs to your shop and what a shipment record means.",
    answers: [
      ["How do I tell finishes apart?", "Each finish has its own price and inventory. Check the selected finish on the product page and match the order line when preparing the parcel."],
      ["How is supplier inventory different?", "Direct stock comes from inventory you hold. Supplier items use a separate stock record. The public organizer pouch listing shows its current availability."],
      ["What does marked shipped mean?", "In the recorded tray example, the merchant recorded the shipment manually. The receipt and fulfillment record refer to the same simulated order. No parcel was dispatched."],
    ],
    action: "See the recorded order", href: "/#example-order",
  },
  {
    slug: "shopping", audience: "Buyers", title: "Products and finishes",
    intro: "Find the right item, compare finishes and share the exact version you’re considering.",
    answers: [
      ["How do I find a product?", "Open the Store to browse the catalog. Use search to narrow the results or choose a collection, then open a product for its materials and dimensions."],
      ["Can I share a particular finish?", "Select the finish on the product page and copy the address from your browser. That link opens the same selection, with its current price and availability."],
      ["Why can I view an item but not add it?", "An item can remain in the catalog when it is unavailable to order. Check the selected finish, or return to the Store to choose an available item."],
    ],
    action: "Browse the store", href: "/store",
  },
  {
    slug: "checkout", audience: "Buyers", title: "Checkout and receipts",
    intro: "Review your cart, sign in as a buyer and see how to read an example receipt.",
    answers: [
      ["Do I need a merchant account to shop?", "Add available items to your cart, then use the buyer account link to sign in or create an account. Merchant sign-in is for shop setup."],
      ["What should I check in my cart?", "Check each item, finish, quantity and subtotal in your cart. The public Store ends with an account cart summary."],
      ["Will I be charged or receive a delivery?", "No. Reviewing your cart does not create an order or arrange a delivery. The example receipt below comes from a separate test order."],
    ],
    action: "View the sample receipt", href: "/studio/recorded-confirmation.png",
  },
]
export const chapterUrl = (slug: string) => slug ? "/help/" + slug : "/help"
