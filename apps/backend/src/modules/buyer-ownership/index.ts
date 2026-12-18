import { Module } from '@medusajs/framework/utils'
import BuyerOwnershipService from './service'

export default Module('buyerOwnership', { service: BuyerOwnershipService })
