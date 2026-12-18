import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaError, type createPgConnection } from '@medusajs/framework/utils'
import {
  createApiKeysWorkflow, createRegionsWorkflow, createSalesChannelsWorkflow, createStoresWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
} from '@medusajs/medusa/core-flows'

const regionName = 'Merqloom PH commercial'
const channelName = 'Merqloom commercial'
const keyTitle = 'Default Publishable API Key'

export function commercialBootstrapSelected() {
  const value = process.env.MERQLOOM_BOOTSTRAP_PROFILE
  if (value !== undefined && value !== 'commercial') throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Unknown bootstrap profile')
  return value === 'commercial'
}

function singleton<T>(rows: T[], valid: (row: T) => boolean) {
  if (rows.length > 1 || rows.some(row => !valid(row))) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Ambiguous commercial topology')
  return rows[0]
}

export async function provisionCommercial(container: MedusaContainer) {
  const db = container.resolve<ReturnType<typeof createPgConnection>>(ContainerRegistrationKeys.PG_CONNECTION)
  // Serialize retries across migration and explicit provisioning callers.
  await db.transaction(async lock => {
    await lock.raw('select pg_advisory_xact_lock(472113807)')
    const [regions, stores, channels, keys] = await Promise.all([
      db('region').whereNull('deleted_at').select('id', 'name', 'currency_code'),
      db('store').whereNull('deleted_at').select('id', 'default_sales_channel_id', 'default_region_id'),
      db('sales_channel').whereNull('deleted_at').select('id', 'name', 'is_disabled'),
      db('api_key').where({ type: 'publishable' }).whereNull('deleted_at').whereNull('revoked_at').select('id', 'title'),
    ])
    const region = singleton(regions, row => row.name === regionName && row.currency_code === 'usd')
    if (!region && (stores.length || channels.length || keys.length)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Existing store has no commercial region')
    if (region) {
      const countries = await db('region_country').where({ region_id: region.id }).whereNull('deleted_at').pluck('iso_2')
      if (countries.length !== 1 || countries[0] !== 'ph') throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Unexpected delivery country')
    }
    const channel = singleton(channels, row => row.name === channelName && !row.is_disabled)
    const store = singleton(stores, row => row.default_sales_channel_id === channel?.id && row.default_region_id === region?.id)
    if (store) {
      const currencies = await db('store_currency').where({ store_id: store.id }).whereNull('deleted_at')
      if (currencies.length !== 1 || currencies[0].currency_code !== 'usd' || !currencies[0].is_default) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Unexpected store currency')
      }
    }
    const key = singleton(keys, row => row.title === keyTitle)
    const links = key ? await db('publishable_api_key_sales_channel')
      .where({ publishable_key_id: key.id }).whereNull('deleted_at').pluck('sales_channel_id') : []
    if (links.length > 1 || links.some(id => id !== channel?.id)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Unexpected publishable key scope')

    const regionId = region?.id ?? (await createRegionsWorkflow(container).run({
      input: { regions: [{ name: regionName, currency_code: 'usd', countries: ['ph'], automatic_taxes: false }] },
    })).result[0].id
    const channelId = channel?.id ?? (await createSalesChannelsWorkflow(container).run({
      input: { salesChannelsData: [{ name: channelName }] },
    })).result[0].id
    if (!store) await createStoresWorkflow(container).run({
      input: { stores: [{ name: 'Default Store', default_sales_channel_id: channelId, default_region_id: regionId,
        supported_currencies: [{ currency_code: 'usd', is_default: true }] }] },
    })
    const keyId = key?.id ?? (await createApiKeysWorkflow(container).run({
      input: { api_keys: [{ title: keyTitle, type: 'publishable', created_by: '' }] },
    })).result[0].id
    if (!links.length) await linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: keyId, add: [channelId] } })
  })
}
