import { readApplicant } from '../(merchant)/session'
import { siteAction } from '../components/site-content'
import SiteFrame from '../components/site-frame'
import { quoteActionEnabled } from '../offer'

// The merchant sign-in is a public entry page, so it sits in the same frame as the start-selling pages: the palette scope, the
// header and the footer. The merchant console keeps its own layout for the pages behind the sign-in.
export default async function AccessLayout({children}:{children:React.ReactNode}) {
  const signedIn = !!await readApplicant().catch(() => null)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled())
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>{children}</SiteFrame>
}
