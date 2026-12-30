import { readApplicant } from '../(merchant)/session'
import { publicEntryElsewhere } from '../entry-guard'
import { siteAction } from '../components/site-content'
import SiteFrame from '../components/site-frame'
import { quoteActionEnabled } from '../offer'

// The Help Center is public, so it sits in the frame of the landing and start-selling pages: the same brand, header and footer.
export default async function HelpLayout({children}:{children:React.ReactNode}) {
  const signedIn = !!await readApplicant().catch(() => null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled(), elsewhere)
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>{children}</SiteFrame>
}
