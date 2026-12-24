import { defineRouteConfig } from '@medusajs/admin-sdk'
import { Badge, Button, Container, Heading, Text } from '@medusajs/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { merchantRequest } from '../../../api/admin/supplier/requests'
import type { FreshnessDecision } from '../../../modules/supplier/freshness'
import type { PublicImportRun } from '../../../modules/supplier/import-audit'
import { call, exceptionsKey, forbidden, mappingsKey, RequestFailed, send } from './api'
import { ExceptionsPanel, historySectionId, jump, stockSectionId, useExceptions } from './exceptions-panel'
import type { SkippedRow } from './mapping-types'
import { skippedSummary } from './mapping-view'
import { MappingsPanel, useMappings, type MappingFilter } from './mappings-panel'
import { asTime, Pagination, Panel } from './ui'
import './suppliers.css'

type RequestView = ReturnType<typeof merchantRequest>
type OrderRow = {order_id:string; display_id:number; state:string; label:string; next:string; reason:string | null; expected_by:string | null; attempts:number}
type Orders = {orders:OrderRow[]; count:number; offset:number; limit:number}
const ordersPageSize = 20
type Overview = {
  sources: { id:string; name:string; freshness:FreshnessDecision }[]
  imports: PublicImportRun[]
  requests: RequestView[]
  canImport:boolean
  proofAvailable:boolean
  nextImportsOffset:number | null
  nextRequestsOffset:number | null
}

const requestStatus: Record<RequestView['status'], string> = {
  pending:'Awaiting first attempt', processing:'Processing', retryable:'Temporary submission failure',
  retry_queued:'Retry queued', accepted:'Mock supplier accepted', failed:'Submission failed',
  reconcile:'Needs reconciliation', canceled:'Order canceled',
}
// A failed, retryable or reconcile request says why, in the merchant's words; any other status keeps its own label.
const requestLine = (request: RequestView) =>
  request.reason && ['failed', 'retryable', 'reconcile'].includes(request.status) ? `Problem: ${request.reason}` : requestStatus[request.status]
const freshnessLabel: Record<FreshnessDecision['reason'], string> = {
  FRESH:'Stock observation is current', STALE:'Stock observation expired', UNKNOWN:'No verified stock observation',
  OUT_OF_STOCK:'No stock in the last observation', FUTURE:'Observation time needs review',
  REFRESH_FAILED:'Latest stock refresh failed', REFRESH_PENDING:'Stock refresh in progress',
  RECONCILIATION:'Stock needs reconciliation', MAPPING_UNAVAILABLE:'No approved product mapping',
  INVALID_CONFIGURATION:'Stock configuration needs review',
}
const importStatus: Record<PublicImportRun['status'], string> = {
  running:'Importing', succeeded:'Imported', rejected:'CSV rejected', failed:'Import failed', reconciliation:'Needs reconciliation',
}

const supplierRequestKey = (id:string) => ['supplier-request', id]

// C6 D2.3: the channel's orders in the merchant's words, including orders still waiting for capture that have no supplier request yet.
function OrdersPanel({offset, setOffset}: {offset:number; setOffset:(value:number)=>void}) {
  const orders = useQuery({
    queryKey:['supplier-orders', offset], queryFn:({signal}) => call<Orders>(`orders?offset=${offset}&limit=${ordersPageSize}`, {signal}),
    placeholderData:previous => previous, gcTime:0, retry:false,
  })
  const data = orders.data
  const next = data && data.offset + data.limit < data.count ? data.offset + data.limit : null
  return <Panel title="Orders">
    <Text size="small" className="text-ui-fg-subtle">Each order shows one state in your words, with the next step.</Text>
    {orders.isError && <Text role="alert" size="small">Orders are temporarily unavailable.</Text>}
    {data && !data.orders.length && <Text size="small">No orders yet.</Text>}
    <ul className="mq-supplier-list" data-orders-list>
      {data?.orders.map(order => <li key={order.order_id} className="mq-supplier-row" data-order-state={order.state}>
        <div><Text weight="plus">Order #{order.display_id}</Text>
          <Text size="small">{order.label}{order.next ? ` · ${order.next}` : ''}</Text>
          {order.expected_by && <Text size="small" className="text-ui-fg-subtle">Expected by {order.expected_by.slice(0, 10)} (simulated)</Text>}</div>
      </li>)}
    </ul>
    <Pagination offset={offset} next={next} working={orders.isFetching} change={setOffset} name="Orders" size={ordersPageSize} />
  </Panel>
}

function ImportForm({source, refresh}: {source:Overview['sources'][number]; refresh:()=>void}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const action = useRef<{file:File; key:string} | null>(null)
  const working = useRef(false)
  const [file, setFile] = useState<File>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const mutation = useMutation({
    mutationFn:async ({file, key}:{file:File; key:string}) =>
      call<{run:PublicImportRun; skipped?:SkippedRow[]}>('imports', send({supplierId:source.id, idempotencyKey:key, csv:await file.text()})),
    onSuccess:({run, skipped}) => {
      if (run.status === 'succeeded') {
        action.current = null
        setFile(undefined)
        if (fileInput.current) fileInput.current.value = ''
        setMessage(`Import complete. ${run.appliedCount} of ${run.rowCount} rows applied. ${skippedSummary(skipped)}`.trim())
      } else if (run.status === 'running') {
        setMessage('This import is still running. Check import history for the result.')
      } else {
        setError(`${importStatus[run.status]}. Check import history for the next step.`)
      }
      refresh()
    },
    onError:(failure:unknown) => {
      setError(forbidden(failure) ? 'You no longer have permission to import stock.' :
        failure instanceof RequestFailed && failure.status === 422 ? 'Check the rejected import in the history below and correct the CSV.' :
        'The import could not be confirmed. Check the import history before resubmitting.')
      refresh()
    },
    onSettled:() => { working.current = false },
  })
  function submit(event:FormEvent) {
    event.preventDefault()
    if (!file || working.current) return
    setMessage('')
    setError('')
    if (file.size > 256 * 1024) {
      setError('Choose a CSV file of 256 KB or less.')
      return
    }
    if (action.current?.file !== file) action.current = {file, key:crypto.randomUUID()}
    working.current = true
    mutation.mutate(action.current)
  }
  return <details className="mq-supplier-disclosure">
    <summary>Import stock</summary>
    <form onSubmit={submit} className="mq-supplier-form" aria-busy={mutation.isPending}>
      <label htmlFor="supplier-csv">Stock CSV</label>
      <input ref={fileInput} id="supplier-csv" type="file" accept=".csv,text/csv" required disabled={mutation.isPending}
        onChange={event => setFile(event.currentTarget.files?.[0])} aria-describedby="supplier-csv-hint" />
      <Text id="supplier-csv-hint" size="small" className="text-ui-fg-subtle">Use the feed approved for {source.name}. Maximum 256 KB.</Text>
      <Button type="submit" size="small" aria-disabled={mutation.isPending}>Import CSV</Button>
      {mutation.isPending && <Text role="status">Importing stock…</Text>}
      {message && <Text role="status">{message}</Text>}
      {error && <Text role="alert">{error}</Text>}
    </form>
  </details>
}

function RequestDetail({id, refresh}: {id:string; refresh:()=> void}) {
  const retryAction = useRef<{key:string; attempt:number} | null>(null)
  const working = useRef(false)
  const path = `requests/${encodeURIComponent(id)}`
  const detail = useQuery({
    queryKey:supplierRequestKey(id), queryFn:({signal}) => call<{request:RequestView}>(path, {signal}),
    gcTime:0, retry:false,
  })
  const retry = useMutation({
    mutationFn:({key, attempt}:{key:string; attempt:number}) => call(`${path}/retry`, send({idempotencyKey:key, attempt})),
    onSettled:() => {
      working.current = false
      void detail.refetch()
      refresh()
    },
  })
  if (detail.isError) return <div className="mq-supplier-detail">
    <Text role="alert">{forbidden(detail.error) ? 'You no longer have access to this request.' : 'Request details are unavailable.'}</Text>
    {!forbidden(detail.error) && <Button variant="secondary" size="small" onClick={() => void detail.refetch()}>Reload details</Button>}
  </div>
  if (!detail.data) return <Text role="status" className="mq-supplier-detail">Loading request…</Text>
  const request = detail.data.request
  const currentRetryError = retry.isError && retry.variables?.attempt === request.attempts && request.status === 'retryable'
  return <div className="mq-supplier-detail">
    <Text weight="plus" role={['retry_queued','accepted'].includes(request.status) ? 'status' : undefined}>{requestLine(request)}</Text>
    {request.status === 'retryable' && <Text size="small" className="text-ui-fg-subtle">
      {request.canRetry ? 'This request can be queued again.' : request.nextAttemptAt ?
        <>Earliest retry {asTime(request.nextAttemptAt)}.</> : 'Retry is unavailable. Contact your operator if it persists.'}
    </Text>}
    {(request.status === 'reconcile' || request.status === 'failed') && <Text size="small">Contact your operator to review this request.</Text>}
    <div className="mq-supplier-actions">
      <Link to={`/orders/${id}`}>Open order</Link>
      {(request.canRetry || retry.isPending) && <Button size="small" aria-disabled={retry.isPending || detail.isFetching}
        onClick={() => {
          if (working.current || detail.isFetching || !request.canRetry) return
          if (retryAction.current?.attempt !== request.attempts) {
            retryAction.current = {key:crypto.randomUUID(), attempt:request.attempts}
          }
          working.current = true
          retry.mutate(retryAction.current)
        }}>Queue retry</Button>}
    </div>
    {retry.isPending && <Text role="status">Queueing retry…</Text>}
    {currentRetryError && <Text role="alert">{forbidden(retry.error) ? 'You no longer have permission to retry.' :
      'The retry could not be confirmed. Check the current status before trying again.'}</Text>}
  </div>
}

const SuppliersPage = () => {
  const queryClient = useQueryClient()
  const [importsOffset, setImportsOffset] = useState(0)
  const [requestsOffset, setRequestsOffset] = useState(0)
  const [ordersOffset, setOrdersOffset] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [mappingFilter, setMappingFilter] = useState<MappingFilter>('all')
  const [mappingOffset, setMappingOffset] = useState(0)
  const mappings = useMappings(mappingFilter, mappingOffset)
  const exceptions = useExceptions(mappings.shown)
  const overview = useQuery({
    queryKey:['supplier-overview', importsOffset, requestsOffset],
    queryFn:({signal}) => call<Overview>(`overview?importsOffset=${importsOffset}&requestsOffset=${requestsOffset}`, {signal}),
    placeholderData:previous => previous, gcTime:0, retry:false,
  })
  const refresh = () => {
    void overview.refetch()
    if (!mappings.shown) return
    void queryClient.invalidateQueries({queryKey:mappingsKey})
    void queryClient.invalidateQueries({queryKey:exceptionsKey})
  }
  function refreshOpenView() {
    refresh()
    if (selected) void queryClient.invalidateQueries({queryKey:supplierRequestKey(selected), exact:true})
  }
  const data = overview.data
  return <section className="mq-suppliers" aria-labelledby="supplier-title">
    <Container className="mq-supplier-title">
      <div><Heading id="supplier-title" level="h1">Suppliers</Heading>
        <Text size="small" className="text-ui-fg-subtle">Check stock freshness, import history and supplier requests.</Text></div>
      {data && !overview.isError && <div className="mq-supplier-actions">
        {mappings.shown && !exceptions.isError && !!exceptions.data?.exceptions.length &&
          <a className="mq-supplier-link" href="#mq-supplier-exceptions" onClick={event => jump(event, 'mq-supplier-exceptions')}>
            {exceptions.data.exceptions.length} {exceptions.data.exceptions.length === 1 ? 'exception' : 'exceptions'}
          </a>}
        <Button size="small" variant="secondary" aria-disabled={overview.isFetching}
          onClick={() => {if (!overview.isFetching) refreshOpenView()}}>Refresh</Button>
      </div>}
    </Container>
    {overview.isFetching && <Text role="status">{data ? 'Refreshing supplier operations…' : 'Loading supplier operations…'}</Text>}
    {overview.isError ? <Container>
      <Text role="alert">{forbidden(overview.error) ? 'Supplier operations are available to the configured store owner.' : 'Supplier operations are temporarily unavailable.'}</Text>
      {!forbidden(overview.error) && <Button size="small" variant="secondary" onClick={refresh}>Try again</Button>}
    </Container> : data && <>
      <Panel title="Stock freshness" id={stockSectionId}>
        {data.sources.length ? data.sources.map(source => <div key={source.id} className="mq-supplier-stock">
          <div><Text weight="plus">{source.name}</Text>
            <Text size="small" className="text-ui-fg-subtle">{source.freshness.observedAt ?
              <>Last observation {asTime(source.freshness.observedAt)}</> : 'No observation available'}</Text></div>
          <div className="mq-supplier-badge">
            <Badge color={source.freshness.eligible ? 'green' : 'grey'}>{freshnessLabel[source.freshness.reason]}</Badge>
            {mappings.query.data && <Text size="small" className="text-ui-fg-subtle">Demo import SKU POUCH-NATURAL</Text>}
          </div>
          {data.canImport && <ImportForm source={source} refresh={refresh} />}
        </div>) : <Text size="small">No approved supplier is configured for this store.</Text>}
      </Panel>
      <OrdersPanel offset={ordersOffset} setOffset={setOrdersOffset} />
      <div className="mq-supplier-activity">
        <Panel title="Supplier requests">
          {data.proofAvailable && <Text size="small" className="text-ui-fg-subtle">Requests use a mock supplier. Shipment status is managed on the order.</Text>}
          {!data.requests.length && <Text size="small">{data.proofAvailable ? 'No supplier requests yet.' : 'Mock requests are unavailable in this environment.'}</Text>}
          <ul className="mq-supplier-list">
            {data.requests.map(request => <li key={request.orderId}>
              <div className="mq-supplier-row">
                <div><Text weight="plus">Order #{request.displayId}</Text>
                  <Text size="small" className="text-ui-fg-subtle">{requestLine(request)} · {request.attempts} {request.attempts === 1 ? 'attempt' : 'attempts'}</Text></div>
                <Button size="small" variant="secondary" aria-expanded={selected === request.orderId}
                  aria-label={`${selected === request.orderId ? 'Hide' : 'Inspect'} request for order #${request.displayId}`}
                  onClick={() => setSelected(selected === request.orderId ? undefined : request.orderId)}>{selected === request.orderId ? 'Hide details' : 'Inspect request'}</Button>
              </div>
              {selected === request.orderId && <RequestDetail key={request.orderId} id={request.orderId} refresh={refresh} />}
            </li>)}
          </ul>
          <Pagination offset={requestsOffset} next={data.nextRequestsOffset} working={overview.isFetching}
            change={value => {setSelected(undefined); setRequestsOffset(value)}} name="Supplier request" />
        </Panel>
        <Panel title="Import history" id={historySectionId}>
          {!data.imports.length && <Text size="small">No stock imports yet.</Text>}
          <ul className="mq-supplier-list">
            {data.imports.map(run => <li key={run.id} className="mq-supplier-row">
              <div><Text weight="plus">{importStatus[run.status]}</Text>
                <Text size="small" className="text-ui-fg-subtle">{asTime(run.startedAt)} · {run.appliedCount} of {run.rowCount} rows applied</Text></div>
              {run.error && <Text size="small">{run.error.row ? `Check CSV row ${run.error.row}.` : 'Review the import with your operator.'}</Text>}
            </li>)}
          </ul>
          <Pagination offset={importsOffset} next={data.nextImportsOffset} working={overview.isFetching} change={setImportsOffset} name="Import history" />
        </Panel>
      </div>
      {mappings.shown && <>
        <ExceptionsPanel queue={exceptions}
          noMappings={mappingFilter === 'all' && mappingOffset === 0 && mappings.query.data?.mappings.length === 0} />
        <MappingsPanel query={mappings.query} filter={mappingFilter} offset={mappingOffset} setFilter={setMappingFilter}
          setOffset={setMappingOffset} sources={data.sources} />
      </>}
    </>}
  </section>
}

export const config = defineRouteConfig({label:'Suppliers'})
export default SuppliersPage
