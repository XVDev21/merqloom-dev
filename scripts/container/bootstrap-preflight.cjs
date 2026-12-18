const { Client } = require('../../apps/storefront/node_modules/pg')

async function check() {
  const profile = process.env.MERQLOOM_BOOTSTRAP_PROFILE
  if (profile !== undefined && profile !== 'commercial') throw new Error('unknown profile')
  const commercial = profile === 'commercial'
  const after = process.argv[2] === 'verify'
  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  try {
    await db.connect()
    const { rows: [schema] } = await db.query("select to_regclass('region') as region")
    if (!schema.region && !after) return
    const { rows: regions } = await db.query("select id, name, currency_code from region where deleted_at is null")
    if (!regions.length && !after) {
      const { rows: [state] } = await db.query(`select
        exists(select 1 from store where deleted_at is null) or
        exists(select 1 from sales_channel where deleted_at is null) or
        exists(select 1 from api_key where type='publishable' and deleted_at is null) as initialized`)
      if (!state.initialized) return
    }
    const name = commercial ? 'Merqloom PH commercial' : 'Philippines demo'
    const currency = commercial ? 'usd' : 'php'
    if (regions.length !== 1 || regions[0].name !== name || regions[0].currency_code !== currency) {
      throw new Error('unexpected bootstrap region')
    }
    if (!commercial || !after) return
    const { rows: topology } = await db.query(`select s.id
      from store s
      join store_currency sc on sc.store_id=s.id and sc.deleted_at is null
      join sales_channel c on c.id=s.default_sales_channel_id and c.deleted_at is null
      join region_country co on co.region_id=s.default_region_id and co.deleted_at is null
      join publishable_api_key_sales_channel l on l.sales_channel_id=c.id and l.deleted_at is null
      join api_key k on k.id=l.publishable_key_id and k.deleted_at is null and k.revoked_at is null
      where s.deleted_at is null and s.default_region_id=$1 and sc.is_default and sc.currency_code='usd'
        and c.name='Merqloom commercial' and not c.is_disabled and co.iso_2='ph'
        and k.type='publishable' and k.title='Default Publishable API Key'
        and (select count(*) from store where deleted_at is null)=1
        and (select count(*) from store_currency where store_id=s.id and deleted_at is null)=1
        and (select count(*) from sales_channel where deleted_at is null)=1
        and (select count(*) from region_country where region_id=$1 and deleted_at is null)=1
        and (select count(*) from publishable_api_key_sales_channel where publishable_key_id=k.id and deleted_at is null)=1
        and (select count(*) from api_key where type='publishable' and deleted_at is null and revoked_at is null)=1`, [regions[0].id])
    if (topology.length !== 1) throw new Error('unexpected commercial topology')
  } finally {
    await db.end().catch(() => {})
  }
}

check().catch(() => {
  console.error('C1_BOOTSTRAP_REJECTED: Verify the database, bootstrap profile and expected topology.')
  process.exitCode = 1
})
