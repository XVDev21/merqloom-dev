import { readApplicant } from '../(merchant)/session'
import { siteAction } from '../components/site-content'
import SiteFrame from '../components/site-frame'
import { quoteActionEnabled } from '../offer'

// The Help Center is public, so it sits in the frame of the landing and start-selling pages: the same brand, header and footer.
export default async function HelpLayout({children}:{children:React.ReactNode}) {
  const signedIn = !!await readApplicant().catch(() => null)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled())
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>{children}</SiteFrame>
}
