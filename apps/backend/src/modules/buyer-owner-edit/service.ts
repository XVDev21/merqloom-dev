import { MedusaService } from '@medusajs/framework/utils'
import { CartTotals } from './models/cart-totals'
import { OwnerEditLease } from './models/owner-edit-lease'

export default class BuyerOwnerEditService extends MedusaService({ OwnerEditLease, CartTotals }) {}
