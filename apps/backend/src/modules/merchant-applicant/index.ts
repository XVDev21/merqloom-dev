import { MedusaService, Module } from '@medusajs/framework/utils'
import { Applicant } from './models/applicant'

export class ApplicantService extends MedusaService({ Applicant }) {}
export default Module('merchantApplicant', { service: ApplicantService })
