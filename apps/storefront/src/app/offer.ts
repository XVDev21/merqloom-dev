import 'server-only'

// The Platform page offer (docs/handoffs/C3-PLATFORM.md, Offer content). Read per request; never cached in a client bundle.
export type Offer = { label:string; includes:string[]; excludes:string[]; quoteBasis:string; replyWindow:string }

// Production stays null until Xyrel approves D2 (offer content) and D3 (staffing) in a reviewed pull request.
// With null the page shows no prices, inclusions or reply window.
export const approvedOffer: Offer | null = null

// The disposable proof only. Every line is labelled as an example wherever it renders.
const exampleOffer: Offer = {
  label:'Example terms for testing only',
  includes:['Store assignment and shop name', 'One product prepared with an operator', 'A private preview before publishing'],
  excludes:['Live payments', 'Supplier ordering'],
  quoteBasis:'Example: priced after a review of your catalog size and stock source.',
  replyWindow:'Example: within two business days',
}

export function quoteProofEnabled() {
  return process.env.MERQLOOM_BOOTSTRAP_PROFILE === 'commercial' && process.env.MERQLOOM_C3_QUOTE_PROOF === 'yes'
}

export function platformOffer(): Offer | null {
  return approvedOffer ?? (quoteProofEnabled() ? exampleOffer : null)
}

// Contract: the quote action appears only when the proof is on or an approved offer exists.
export function quoteActionEnabled() {
  return quoteProofEnabled() || approvedOffer !== null
}
