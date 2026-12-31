// B2-Q: the browser selectors for the cart-prices spec. Each is a source string that must be present in the file named
// (scripts/cart-prices-selectors.test.mjs checks it). Source of truth: the storefront files on the base, not a guess.
export const selectors = {
  // Journey A: the notice text the cart shows for a changed line (cart/page.tsx renders "Price changed from X to Y").
  notice: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'Price changed from' },
  // Journey C: the confirmation form on the cart page.
  confirmAction: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'value="accept-prices"' },
  confirmPrices: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'name="prices"' },
  confirmNext: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'name="next"' },
  confirmButton: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'Review changes and continue' },
  // Journey B: the checkout form, posted to the checkout action.
  checkoutForm: { file: 'apps/storefront/src/app/store/checkout/checkout-form.tsx', text: 'action="/store/checkout/action"' },
  // The confirmed notice after a successful confirm.
  confirmedNotice: { file: 'apps/storefront/src/app/store/cart/page.tsx', text: 'Prices confirmed.' },
}
