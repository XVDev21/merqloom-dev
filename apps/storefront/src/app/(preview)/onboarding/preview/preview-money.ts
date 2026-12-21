// Producer-supplied USD in major units, formatted like retail prices without importing any cart code.
const usd = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'USD', currencyDisplay: 'code' })

export function previewMoney(amount: number) {
  return usd.format(amount)
}
