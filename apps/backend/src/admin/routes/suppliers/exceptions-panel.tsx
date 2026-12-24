import { Badge, Button, Text } from '@medusajs/ui'
import { useQuery } from '@tanstack/react-query'
import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { call, exceptionsKey, forbidden, mappingKey, mappingPath, mappingRoute } from './api'
import type { ExceptionQueue, MappingDetail, SupplierException } from './mapping-types'
import { formatAge, kindLabel, nextStep, type NextStep } from './mapping-view'
import { asTime, Panel } from './ui'

export const stockSectionId = 'mq-supplier-stock'
export const historySectionId = 'mq-supplier-history'

// Moves to a section of this page: opens the import form there and takes the keyboard with it.
export function jump(event:MouseEvent, id:string) {
  event.preventDefault()
  const section = document.getElementById(id)
  section?.querySelectorAll('details').forEach(details => { details.open = true })
  section?.focus()
}

function StepLink({item, step}: {item:SupplierException; step:NextStep}) {
  const about = `${step.label}: ${item.reference.externalSku}`
  if (step.target === 'mapping') return <Link className="mq-supplier-link" to={mappingRoute(item.mappingRef)} aria-label={about}>{step.label}</Link>
  const section = step.target === 'stock' ? stockSectionId : historySectionId
  return <a className="mq-supplier-link" href={`#${section}`} aria-label={about} onClick={event => jump(event, section)}>{step.label}</a>
}

// The queue does not say whether an approved mapping is still linked, so ask the mapping itself.
function StockSetupStep({item}: {item:SupplierException}) {
  const detail = useQuery({
    queryKey:mappingKey(item.mappingRef),
    queryFn:({signal}) => call<MappingDetail>(mappingPath(item.mappingRef), {signal}),
    gcTime:0, retry:false,
  })
  return <StepLink item={item} step={nextStep(item, detail.data?.mapping.linked)} />
}

function Row({item}: {item:SupplierException}) {
  const {reference} = item
  return <li className="mq-supplier-row">
    <div className="mq-supplier-identity">
      <Text weight="plus">{kindLabel[item.kind] ?? item.kind}</Text>
      <Text size="small" className="text-ui-fg-subtle">
        {reference.externalSku} · {reference.variantSku ?? 'variant without SKU'} · for {formatAge(item.ageSeconds)}
      </Text>
    </div>
    <div className="mq-supplier-actions">
      <Badge size="2xsmall" color={item.blocking ? 'red' : 'orange'}>{item.blocking ? 'Blocks selling' : 'To review'}</Badge>
      {item.kind === 'MAPPING_UNAVAILABLE' ? <StockSetupStep item={item} /> : <StepLink item={item} step={nextStep(item)} />}
    </div>
  </li>
}

export function useExceptions(enabled:boolean) {
  return useQuery({
    queryKey:exceptionsKey, enabled,
    queryFn:({signal}) => call<ExceptionQueue>('exceptions', {signal}),
    gcTime:0, retry:false,
  })
}

export function ExceptionsPanel({queue, noMappings}: {queue:ReturnType<typeof useExceptions>; noMappings:boolean}) {
  const {data, isError, isFetching} = queue
  const blocking = data?.exceptions.filter(item => item.blocking).length ?? 0
  const advisory = (data?.exceptions.length ?? 0) - blocking
  // A failed read never looks clear: no list and no all-clear while the last read failed.
  return <Panel title="Exceptions" id="mq-supplier-exceptions">
    {isError ? <>
      <Text size="small" role="alert">{forbidden(queue.error) ? 'You do not have access to exceptions.' :
        'Exceptions could not be loaded. This does not mean there are none.'}</Text>
      {!forbidden(queue.error) && <div><Button variant="secondary" size="small" onClick={() => void queue.refetch()}>Try again</Button></div>}
    </> : !data ? <Text size="small" role="status">Checking supplied variants…</Text> : <>
      <Text size="small" className="text-ui-fg-subtle" role="status">
        {blocking} blocking · {advisory} to review · checked {asTime(data.asOf)}{isFetching && ' · checking again…'}
      </Text>
      {data.exceptions.length ? <ul className="mq-supplier-list">
        {data.exceptions.map(item => <Row key={`${item.mappingRef}:${item.kind}`} item={item} />)}
      </ul> : <Text size="small">{noMappings ? 'No mappings yet, so there is nothing to check.' :
        'No exceptions. Nothing found by these checks is blocking a supplied variant.'}</Text>}
    </>}
  </Panel>
}
