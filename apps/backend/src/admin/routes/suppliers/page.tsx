import { defineRouteConfig } from '@medusajs/admin-sdk'
import { Badge, Button, Container, Heading, Text } from '@medusajs/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { merchantRequest } from '../../../api/admin/supplier/requests'
import type { FreshnessDecision } from '../../../modules/supplier/freshness'
import type { PublicImportRun } from '../../../modules/supplier/import-audit'
import './suppliers.css'

type RequestView = ReturnType<typeof merchantRequest>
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

class RequestFailed extends Error {
  constructor(readonly status:number, readonly code?:string) { super('Supplier request failed.') }
}

async function call<T>(path:string, options:RequestInit = {}):Promise<T> {
  const response = await fetch(`/admin/supplier/${path}`, {credentials:'same-origin', cache:'no-store', ...options})
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw new RequestFailed(response.status, result?.error?.code ?? result?.run?.error?.code)
  return result
}

const send = (body:unknown):RequestInit => ({method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short'})
const asTime = (value:string) => <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
const forbidden = (error:unknown) => error instanceof RequestFailed && [401,403].includes(error.status)
const supplierRequestKey = (id:string) => ['supplier-request', id]

function Panel({title, children}: {title:string; children:ReactNode}) {
  return <Container className="mq-supplier-panel"><Heading level="h2">{title}</Heading>{children}</Container>
}

function Pagination({offset, next, change, working, name}: {
  offset:number; next:number | null; change:(value:number)=>void; working:boolean; name:string
}) {
  if (!offset && next === null) return null
  return <div className="mq-supplier-actions" role="group" aria-label={`${name} pages`}>
    <Button variant="secondary" size="small" disabled={!offset || working} onClick={() => change(Math.max(0, offset - 12))}>Previous</Button>
    <Button variant="secondary" size="small" disabled={next === null || working} onClick={() => {if (next !== null) change(next)}}>Next</Button>
  </div>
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
      call<{run:PublicImportRun}>('imports', send({supplierId:source.id, idempotencyKey:key, csv:await file.text()})),
    onSuccess:({run}) => {
      if (run.status === 'succeeded') {
        action.current = null
        setFile(undefined)
        if (fileInput.current) fileInput.current.value = ''
        setMessage(`Import complete. ${run.appliedCount} of ${run.rowCount} rows applied.`)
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
    <Text weight="plus" role={['retry_queued','accepted'].includes(request.status) ? 'status' : undefined}>{requestStatus[request.status]}</Text>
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
  const [selected, setSelected] = useState<string>()
  const overview = useQuery({
    queryKey:['supplier-overview', importsOffset, requestsOffset],
    queryFn:({signal}) => call<Overview>(`overview?importsOffset=${importsOffset}&requestsOffset=${requestsOffset}`, {signal}),
    placeholderData:previous => previous, gcTime:0, retry:false,
  })
  const refresh = () => { void overview.refetch() }
  function refreshOpenView() {
    refresh()
    if (selected) void queryClient.invalidateQueries({queryKey:supplierRequestKey(selected), exact:true})
  }
  const data = overview.data
  return <section className="mq-suppliers" aria-labelledby="supplier-title">
    <Container className="mq-supplier-title">
      <div><Heading id="supplier-title" level="h1">Suppliers</Heading>
        <Text size="small" className="text-ui-fg-subtle">Check stock freshness, import history and supplier requests.</Text></div>
      {data && !overview.isError && <Button size="small" variant="secondary" aria-disabled={overview.isFetching}
        onClick={() => {if (!overview.isFetching) refreshOpenView()}}>Refresh</Button>}
    </Container>
    {overview.isFetching && <Text role="status">{data ? 'Refreshing supplier operations…' : 'Loading supplier operations…'}</Text>}
    {overview.isError ? <Container>
      <Text role="alert">{forbidden(overview.error) ? 'Supplier operations are available to the configured store owner.' : 'Supplier operations are temporarily unavailable.'}</Text>
      {!forbidden(overview.error) && <Button size="small" variant="secondary" onClick={refresh}>Try again</Button>}
    </Container> : data && <>
      <Panel title="Stock freshness">
        {data.sources.length ? data.sources.map(source => <div key={source.id} className="mq-supplier-stock">
          <div><Text weight="plus">{source.name}</Text>
            <Text size="small" className="text-ui-fg-subtle">{source.freshness.observedAt ?
              <>Last observation {asTime(source.freshness.observedAt)}</> : 'No observation available'}</Text></div>
          <Badge color={source.freshness.eligible ? 'green' : 'grey'}>{freshnessLabel[source.freshness.reason]}</Badge>
          {data.canImport && <ImportForm source={source} refresh={refresh} />}
        </div>) : <Text size="small">No approved supplier is configured for this store.</Text>}
      </Panel>
      <div className="mq-supplier-activity">
        <Panel title="Supplier requests">
          {data.proofAvailable && <Text size="small" className="text-ui-fg-subtle">Requests use a mock supplier. Shipment status is managed on the order.</Text>}
          {!data.requests.length && <Text size="small">{data.proofAvailable ? 'No supplier requests yet.' : 'Mock requests are unavailable in this environment.'}</Text>}
          <ul className="mq-supplier-list">
            {data.requests.map(request => <li key={request.orderId}>
              <div className="mq-supplier-row">
                <div><Text weight="plus">Order {request.orderId.slice(-8).toUpperCase()}</Text>
                  <Text size="small" className="text-ui-fg-subtle">{requestStatus[request.status]} · {request.attempts} {request.attempts === 1 ? 'attempt' : 'attempts'}</Text></div>
                <Button size="small" variant="secondary" aria-expanded={selected === request.orderId}
                  aria-label={`${selected === request.orderId ? 'Hide' : 'Inspect'} request for order ${request.orderId.slice(-8).toUpperCase()}`}
                  onClick={() => setSelected(selected === request.orderId ? undefined : request.orderId)}>{selected === request.orderId ? 'Hide details' : 'Inspect request'}</Button>
              </div>
              {selected === request.orderId && <RequestDetail key={request.orderId} id={request.orderId} refresh={refresh} />}
            </li>)}
          </ul>
          <Pagination offset={requestsOffset} next={data.nextRequestsOffset} working={overview.isFetching}
            change={value => {setSelected(undefined); setRequestsOffset(value)}} name="Supplier request" />
        </Panel>
        <Panel title="Import history">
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
    </>}
  </section>
}

export const config = defineRouteConfig({label:'Suppliers'})
export default SuppliersPage
