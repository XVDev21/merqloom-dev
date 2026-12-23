// The quote request interface contract (C3 Amendment 1): the shapes the pages pass in, the text rules, the dates and every visible
// sentence. The pages and server actions belong to the integration lane; they pass data and actions and write no copy.

export const catalogSizes = ['1-10', '11-50', '51-200', 'over-200'] as const
export const stockSources = ['held', 'supplier', 'both', 'unsure'] as const
export const launchWindows = ['within-1-month', '1-3-months', 'later', 'unsure'] as const
export type CatalogSize = typeof catalogSizes[number]
export type StockSource = typeof stockSources[number]
export type LaunchWindow = typeof launchWindows[number]
export type CloseReason = 'quoted' | 'declined' | 'withdrawn' | 'no-response'

// Structural copies of the contract bodies. The strict decoder and the actions stay with the integration lane.
export type QuoteSummary = {
  id: string; status: 'open' | 'contacted' | 'closed'; revision: number
  createdAt: string; contactedAt: string | null; closedAt: string | null; closeReason: CloseReason | null
  businessName: string; productSummary: string; catalogSize: CatalogSize; stockSource: StockSource; launchWindow: LaunchWindow; note: string
}
export type QuoteView =
  | { state: 'none'; contactEmail: string; requestKey: string; canRequest: boolean; nextAt: string | null }
  | { state: 'open'; contactEmail: string; request: QuoteSummary }
  | { state: 'contacted'; contactEmail: string; request: QuoteSummary }
  | { state: 'closed'; contactEmail: string; requestKey: string; canRequest: boolean; nextAt: string | null; request: QuoteSummary }

export type QuoteField = 'businessName' | 'productSummary' | 'catalogSize' | 'stockSource' | 'launchWindow' | 'note' | 'consent'
export type QuoteInput = {
  requestKey: string; businessName: string; productSummary: string; catalogSize: string; stockSource: string; launchWindow: string; note: string; consent: boolean
}
export type QuoteFeedback = {
  error?: 'invalid' | 'limit' | 'large' | 'service'
  fields?: string[]
  nextAt?: string | null
  input?: QuoteInput
}
export type QuoteNotice = 'conflict' | 'uncertain' | 'expired' | 'unavailable' | 'withdraw-conflict'
export type QuoteProblemKind = 'expired' | 'unavailable' | 'service'

export const quoteTitle = 'Quote request | Merqloom'

export const textRules = {
  businessName: { min: 2, max: 80, lines: false },
  productSummary: { min: 10, max: 280, lines: true },
  note: { min: 0, max: 1000, lines: true },
} as const
export type TextField = keyof typeof textRules
type Check = { ok: true; count: number; value: string } | { ok: false; reason: 'required' | 'length' | 'characters'; count: number }

// The server's rule: NFC, CRLF to LF where line breaks are allowed, no control, format or separator characters, trim, count code points.
export function checkQuoteText(field: TextField, raw: string): Check {
  const rule = textRules[field]
  if (!raw.isWellFormed()) return { ok: false, reason: 'characters', count: 0 }
  const value = (rule.lines ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(rule.lines ? value.replaceAll('\n', '') : value)) return { ok: false, reason: 'characters', count: 0 }
  const trimmed = value.trim()
  const count = [...trimmed].length
  if (count === 0 && rule.min > 0) return { ok: false, reason: 'required', count }
  if (count < rule.min || count > rule.max) return { ok: false, reason: 'length', count }
  return { ok: true, count, value: trimmed }
}

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
// Asia/Manila has no daylight saving. The parts come from Intl so the zone is named, and the sentence is assembled by hand so it does not
// move with the ICU version.
function manila(iso: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map(part => [part.type, part.value]))
  return { year: parts.year, month: months[Number(parts.month) - 1], day: String(Number(parts.day)), hour: Number(parts.hour), minute: parts.minute }
}
export function formatManilaDate(iso: string) {
  const { day, month, year } = manila(iso)
  return `${day} ${month} ${year}`
}
export function formatManilaDateTime(iso: string) {
  const { hour, minute } = manila(iso)
  return `${formatManilaDate(iso)}, ${hour % 12 || 12}:${minute} ${hour < 12 ? 'am' : 'pm'}`
}

export const labels = {
  catalogSize: { '1-10': '1 to 10 products', '11-50': '11 to 50 products', '51-200': '51 to 200 products', 'over-200': 'More than 200 products' },
  stockSource: { held: 'I hold the stock myself', supplier: 'Mostly from suppliers', both: 'Some of each', unsure: 'I’m not sure yet' },
  launchWindow: { 'within-1-month': 'Within a month', '1-3-months': 'In one to three months', later: 'Later than that', unsure: 'I’m not sure yet' },
} as const
export const label = (group: keyof typeof labels, value: string) => (labels[group] as Record<string, string>)[value] ?? value

export const copy = {
  title: 'Request a quote',
  intro: 'Tell us about your shop so an operator can prepare a quote.',
  contact: 'We’ll use your account email address:',
  noCommitment: 'A quote request doesn’t assign a store, publish anything, take payment or create a commitment.',
  next: 'An operator will review your request and contact you at this address.',
  consent: 'Merqloom may contact me at this address about this request.',
  send: 'Send request',
  sending: 'Sending…',
  fields: {
    businessName: { label: 'Business name', hint: '2 to 80 characters.' },
    productSummary: { label: 'What do you sell?', hint: '10 to 280 characters. Line breaks are fine.' },
    catalogSize: { label: 'How many products do you expect to list?' },
    stockSource: { label: 'Where does your stock come from?' },
    launchWindow: { label: 'When would you like to open?' },
    note: { label: 'Anything else we should know? (optional)', hint: 'Up to 1,000 characters. Line breaks are fine.' },
  },
  choose: 'Choose one',
  summaryTitle: 'Check these fields',
  summaryFallback: 'Check the form and try again.',
  limit: 'You’ve reached the limit of three requests in 24 hours.',
  received: 'Request received',
  contacted: 'We contacted you',
  closed: 'Request closed',
  withdrawSummary: 'Withdraw this request',
  withdrawWarning: 'Withdrawing closes this request for good. A later request counts toward the limit of three requests in 24 hours.',
  withdraw: 'Withdraw request',
  withdrawing: 'Withdrawing…',
  retryNotice: 'We couldn’t confirm your request.',
  retryBody: 'We couldn’t confirm whether your request went through. If it did not, you can send the same request again. Sending it again is safe: it will not create a second request.',
  retrySend: 'Send the same request again',
  retryStartOver: 'Start over',
  recapTitle: 'The request you sent',
  conflict: 'This page was out of date. Here is where your request stands.',
  withdrawConflict: 'Your request changed before we could withdraw it. Check the status below.',
  tooLarge: 'That request is too long to send. Shorten your answers and try again.',
  serviceFeedback: 'We couldn’t send your request. Your answers are still here. Try again.',
  closedNew: 'You can send a new request below.',
  closedUnknown: 'This request is closed.',
  expired: { title: 'Your session expired.', body: 'Your request was not sent. Sign in again to continue.', action: 'Sign in' },
  unavailable: { title: 'Shop access is unavailable.' },
  service: { title: 'Quote requests are temporarily unavailable.', action: 'Try again' },
  back: 'Back to setup',
  card: { title: 'Quote', none: 'Ask for a quote for assisted setup.', request: 'Request a quote', view: 'View your request', again: 'Send a new request' },
  summaryLabels: { businessName: 'Business name', productSummary: 'What you sell', catalogSize: 'Products', stockSource: 'Stock', launchWindow: 'Opening', note: 'Note' },
} as const

export const outcomes: Record<CloseReason, string> = {
  quoted: 'We replied with a quote.',
  declined: 'We couldn’t take this request on.',
  withdrawn: 'You withdrew this request.',
  'no-response': 'We closed this request because we didn’t hear back from you.',
}
export const outcome = (reason: string | null) => (reason && reason in outcomes ? outcomes[reason as CloseReason] : copy.closedUnknown)
export const submittedText = (iso: string) => `Submitted ${formatManilaDate(iso)}.`
export const contactedText = (iso: string) => `We contacted you on ${formatManilaDate(iso)}.`
export const closedText = (iso: string) => `Closed on ${formatManilaDate(iso)}.`
export const limitText = (nextAt: string | null | undefined) => nextAt
  ? `${copy.limit} You can send another after ${formatManilaDateTime(nextAt)} (Asia/Manila).`
  : copy.limit

export function fieldMessage(field: QuoteField, check?: Check) {
  switch (field) {
    case 'businessName': return check && !check.ok && check.reason === 'characters' ? 'Remove invisible or formatting characters, and keep the name on one line.' : 'Enter your business name, 2 to 80 characters.'
    case 'productSummary': return check && !check.ok && check.reason === 'characters' ? 'Remove invisible or formatting characters. Line breaks are fine.' : 'Describe what you sell in 10 to 280 characters.'
    case 'note': return check && !check.ok && check.reason === 'characters' ? 'Remove invisible or formatting characters. Line breaks are fine.' : 'Use up to 1,000 characters.'
    case 'consent': return 'Tick the box so we know we may contact you.'
    default: return 'Choose one.'
  }
}
export const quoteFields: QuoteField[] = ['businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent']
export const isQuoteField = (name: string): name is QuoteField => (quoteFields as string[]).includes(name)
