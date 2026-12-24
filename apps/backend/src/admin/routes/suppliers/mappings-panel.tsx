import { Button, Label, Select, Text } from '@medusajs/ui'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { call, failureOf, forbidden, mappingRoute, mappingsKey } from './api'
import { DraftForm } from './draft-form'
import type { MappingPage, MappingStatus, MappingView } from './mapping-types'
import { formatMoney, isGateOff, statusLabel } from './mapping-view'
import { Pagination, Panel, StatusBadge } from './ui'

export type MappingFilter = MappingStatus | 'all'

// The first read also tells whether the mapping proof is on. Off is a value (null), so nothing flashes on a later read.
export function useMappings(filter:MappingFilter, offset:number) {
  const query = useQuery({
    queryKey:[...mappingsKey, filter, offset],
    queryFn:async ({signal}) => {
      try {
        return await call<MappingPage>(`mappings?offset=${offset}${filter === 'all' ? '' : `&status=${filter}`}`, {signal})
      } catch (error) {
        if (isGateOff(failureOf(error))) return null
        throw error
      }
    },
    placeholderData:keepPreviousData, gcTime:0, retry:false,
  })
  return {query, shown:query.data !== null && (query.data !== undefined || query.errorUpdateCount > 0)}
}

function Row({mapping}: {mapping:MappingView}) {
  const variant = mapping.variant
  return <li className="mq-supplier-row">
    <div className="mq-supplier-identity">
      <Text weight="plus">{mapping.externalSku}</Text>
      <Text size="small" className="text-ui-fg-subtle">
        {variant ? [variant.title, variant.sku ?? 'no SKU'].filter(Boolean).join(' · ') : 'No linked variant'}
        {' · '}{mapping.cost ? formatMoney(mapping.cost) : 'No cost'}
      </Text>
      {mapping.status === 'approved' && mapping.linked === false && <Text size="small">Retirement not finished</Text>}
    </div>
    <div className="mq-supplier-actions">
      <StatusBadge status={mapping.status} />
      <Link className="mq-supplier-link" to={mappingRoute(mapping.id)} aria-label={`Open mapping ${mapping.externalSku}`}>Open</Link>
    </div>
  </li>
}

export function MappingsPanel({query, filter, offset, setFilter, setOffset, sources}: {
  query:ReturnType<typeof useMappings>['query']; filter:MappingFilter; offset:number
  setFilter:(value:MappingFilter)=>void; setOffset:(value:number)=>void
  sources:{id:string; name:string}[]
}) {
  const {data, isError, isFetching} = query
  return <Panel title="Mappings" id="mq-supplier-mappings">
    <div className="mq-supplier-field mq-supplier-filter">
      <Label htmlFor="mapping-status" size="small">Status</Label>
      <Select size="small" value={filter} onValueChange={value => { setOffset(0); setFilter(value as MappingFilter) }}>
        <Select.Trigger id="mapping-status"><Select.Value /></Select.Trigger>
        <Select.Content>
          <Select.Item value="all">All statuses</Select.Item>
          {(Object.keys(statusLabel) as MappingStatus[]).map(status => <Select.Item key={status} value={status}>{statusLabel[status]}</Select.Item>)}
        </Select.Content>
      </Select>
    </div>
    {isError ? <>
      <Text size="small" role="alert">{forbidden(query.error) ? 'You do not have access to mappings.' : 'Mappings could not be loaded.'}</Text>
      {!forbidden(query.error) && <div><Button size="small" variant="secondary" onClick={() => void query.refetch()}>Try again</Button></div>}
    </> : !data ? <Text size="small" role="status">Loading mappings…</Text> : <>
      {isFetching && <Text size="small" role="status">Refreshing mappings…</Text>}
      {!data.canMap && <Text size="small" className="text-ui-fg-subtle">You can view mappings but not change them.</Text>}
      {data.mappings.length ? <ul className="mq-supplier-list">{data.mappings.map(mapping => <Row key={mapping.id} mapping={mapping} />)}</ul> :
        <Text size="small">{filter === 'all' ? 'No mappings yet.' : 'No mappings with this status.'}</Text>}
      <Pagination offset={offset} next={data.nextOffset} working={isFetching} change={setOffset} name="Mapping" size={50} />
      {data.canMap && sources.length > 0 && <DraftForm sources={sources} />}
    </>}
  </Panel>
}
