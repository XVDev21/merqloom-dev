import { decodePublic, readPublicationJson, type ShopPresentation } from '../(merchant)/onboarding/publish/view'

// Public Store requests never use the private merchant or cart session.
export async function readShopIdentity(): Promise<ShopPresentation | null> {
  const key = process.env.MEDUSA_PUBLISHABLE_KEY
  const backend = process.env.MEDUSA_BACKEND_URL
  if (!key || !backend || process.env.MERQLOOM_BOOTSTRAP_PROFILE !== 'commercial'
    || process.env.MERQLOOM_C2_SETUP_PROOF !== 'yes'
    || process.env.MERQLOOM_C2_PRESENTATION_PROOF !== 'yes'
    || process.env.MERQLOOM_C2_PUBLICATION_PROOF !== 'yes') return null

  try {
    const response = await fetch(new URL('/store/shop-presentation', backend), {
      headers: { 'x-publishable-api-key': key },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    })
    if (response.status !== 200) {
      await response.body?.cancel()
      return null
    }
    return decodePublic(await readPublicationJson(response))
  } catch {
    // An unavailable introduction must not prevent catalog access.
    return null
  }
}
