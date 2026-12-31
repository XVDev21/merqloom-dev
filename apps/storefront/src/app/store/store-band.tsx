// B4: the utility band as this visitor sees it. Notifications is a link only for a signed-in shopper whose order history exists.
import { shopperEmail } from './account/identity'
import { ownershipEnabled } from './account/ownership'
import StoreUtilities from './store-utilities'

export default async function StoreBand() {
  return <StoreUtilities updates={ownershipEnabled() && await shopperEmail() !== null} />
}
