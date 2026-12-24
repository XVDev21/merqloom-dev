import { Button, Container, Heading, Label, Select, Text, usePrompt } from '@medusajs/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { call, failureOf, forbidden, mappingKey, mappingPath, mappingRoute, send } from '../../api'
import { CostFields } from '../../draft-form'
import type { Currency, MappingDetail, MappingView, Money, RetireReason } from '../../mapping-types'
import { formatMoney, inputAmount, keyedAction, parseAmount, reasonLabel, type Keyed } from '../../mapping-view'
import { asTime, StatusBadge } from '../../ui'
import { useWrite, WriteStatus } from '../../writes'
import '../../suppliers.css'

type Written = {mapping:MappingView}
type Write<V> = ReturnType<typeof useWrite<V>>

function CostForm({mapping, write}: {mapping:MappingView; write:Write<{revision:number; cost:Money}>}) {
  // Local edits survive a conflict, so the operator can compare them with the saved value.
  const [amount, setAmount] = useState(mapping.cost ? inputAmount(mapping.cost.amount) : '')
  const [currency, setCurrency] = useState<Currency>(mapping.cost?.currency ?? 'USD')
  const [invalid, setInvalid] = useState(false)
  function submit(event:FormEvent) {
    event.preventDefault()
    const minor = parseAmount(amount)
    if (minor === null || mapping.revision === null) {
      setInvalid(true)
      document.getElementById('cost-amount')?.focus()
      return
    }
    write.run({revision:mapping.revision, cost:{amount:minor, currency}})
  }
  const edit = <T,>(set:(value:T)=>void) => (value:T) => { set(value); setInvalid(false); write.clear() }
  return <form onSubmit={submit} className="mq-supplier-form" aria-busy={write.pending} noValidate>
    <CostFields idPrefix="cost-amount" label="Supplier cost" amount={amount} currency={currency} invalid={invalid}
      setAmount={edit(setAmount)} setCurrency={edit(setCurrency)} />
    {invalid && <Text size="small" className="text-ui-fg-error" role="alert">Enter an amount such as 12.50, with at most two decimal places.</Text>}
    <Button type="submit" size="small" variant="secondary" aria-disabled={write.pending}>Save cost</Button>
  </form>
}

function RetireForm({mapping, write}: {mapping:MappingView; write:Write<{revision:number; reason:RetireReason}>}) {
  const prompt = usePrompt()
  const [reason, setReason] = useState<RetireReason | ''>('')
  const [missing, setMissing] = useState(false)
  async function submit(event:FormEvent) {
    event.preventDefault()
    if (write.pending || mapping.revision === null) return
    if (!reason) {
      setMissing(true)
      document.getElementById('retire-reason')?.focus()
      return
    }
    const revision = mapping.revision
    if (mapping.status === 'approved' && !await prompt({
      title:`Retire ${mapping.externalSku}?`,
      description:`This stops the mapping from supplying its variant. The supplier SKU ${mapping.externalSku} cannot be used again for a new mapping.`,
      confirmText:'Retire mapping', cancelText:'Keep mapping',
    })) return
    write.run({revision, reason})
  }
  return <form onSubmit={submit} className="mq-supplier-form" aria-busy={write.pending} noValidate>
    <div className="mq-supplier-field">
      <Label htmlFor="retire-reason" size="small" weight="plus">Reason for retiring</Label>
      <Select size="small" value={reason} onValueChange={value => { setReason(value as RetireReason); setMissing(false); write.clear() }}>
        <Select.Trigger id="retire-reason" aria-invalid={missing}><Select.Value placeholder="Choose a reason" /></Select.Trigger>
        <Select.Content>{(Object.keys(reasonLabel) as RetireReason[]).map(value =>
          <Select.Item key={value} value={value}>{reasonLabel[value]}</Select.Item>)}</Select.Content>
      </Select>
      {missing && <Text size="small" className="text-ui-fg-error" role="alert">Choose a reason before retiring.</Text>}
    </div>
    <Button type="submit" size="small" variant="danger" aria-disabled={write.pending}>Retire mapping</Button>
  </form>
}

function Actions({mapping, canMap, reload}: {mapping:MappingView; canMap:boolean; reload:()=>void}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [adoptKey, setAdoptKey] = useState<Keyed | null>(null)
  const path = mappingPath(mapping.id)
  const show = (current:MappingView) => queryClient.setQueryData<MappingDetail>(mappingKey(current.id), {mapping:current, canMap})

  const adopt = useWrite({
    send:({key}:{key:string}) => call<Written>(`${path}/adopt`, send({idempotencyKey:key})),
    intent:() => ({type:'adopt'}), saved:'Adopted as a draft.',
    // Adoption gives the mapping its own ID.
    done:current => { show(current); if (current.id !== mapping.id) navigate(mappingRoute(current.id), {replace:true}) },
  })
  const cost = useWrite({
    send:(body:{revision:number; cost:Money}) => call<Written>(`${path}/cost`, send(body)),
    intent:body => ({type:'cost', cost:body.cost}), saved:'Cost saved.', done:show,
  })
  const approve = useWrite({
    send:(body:{revision:number}) => call<Written>(`${path}/approve`, send(body)),
    intent:() => ({type:'approve'}), saved:'Mapping approved.', done:show,
  })
  const retire = useWrite({
    send:(body:{revision:number; reason:RetireReason}) => call<Written>(`${path}/retire`, send(body)),
    intent:() => ({type:'retire'}), saved:'Mapping retired.', done:show,
  })

  const editable = canMap && (mapping.status === 'draft' || mapping.status === 'approved')
  function adoptNow() {
    const next = keyedAction(adoptKey, {id:mapping.id}, () => crypto.randomUUID())
    setAdoptKey(next)
    adopt.run({key:next.key})
  }
  const section = (content:ReactNode) => <div className="mq-supplier-step">{content}</div>

  // Each status stays mounted after its control leaves, so the result of a write is never lost.
  return <>
    {section(<>
      {canMap && mapping.status === 'legacy' && <>
        <Text size="small">This mapping came from an import before review existed. Adopt it, then review and approve it.</Text>
        <Button size="small" aria-disabled={adopt.pending} onClick={adoptNow}>Adopt for review</Button>
      </>}
      <WriteStatus write={adopt} current={mapping} pendingText="Adopting…" reload={reload} />
    </>)}
    {section(<>
      {editable && <CostForm key={mapping.id} mapping={mapping} write={cost} />}
      <WriteStatus write={cost} current={mapping} pendingText="Saving the cost…" reload={reload} />
    </>)}
    {section(<>
      {canMap && mapping.status === 'draft' && <>
        <Text size="small" className="text-ui-fg-subtle">{mapping.cost ?
          `Approval uses the saved supplier cost, ${formatMoney(mapping.cost)}.` : 'Add the supplier cost before approving.'}</Text>
        <Button size="small" disabled={!mapping.cost} aria-disabled={approve.pending}
          onClick={() => { if (mapping.revision !== null) approve.run({revision:mapping.revision}) }}>Approve mapping</Button>
      </>}
      <WriteStatus write={approve} current={mapping} pendingText="Approving…" reload={reload} />
    </>)}
    {section(<>
      {editable && <RetireForm key={mapping.id} mapping={mapping} write={retire} />}
      <WriteStatus write={retire} current={mapping} pendingText="Retiring…" reload={reload} />
    </>)}
  </>
}

function Fact({name, children}: {name:string; children:ReactNode}) {
  return <div><dt className="text-ui-fg-subtle">{name}</dt><dd>{children}</dd></div>
}

function Facts({mapping}: {mapping:MappingView}) {
  const variant = mapping.variant
  return <dl className="mq-supplier-facts">
    <Fact name="Supplier">{mapping.supplierCode}</Fact>
    <Fact name="Supplier SKU">{mapping.externalSku}</Fact>
    <Fact name="Variant">
      {variant ? [variant.title, variant.sku ?? 'no SKU'].filter(Boolean).join(' · ') : 'No linked variant'}
      {variant?.productId && <> · <Link className="mq-supplier-link" to={`/products/${variant.productId}/variants/${variant.id}`}>Open variant</Link></>}
    </Fact>
    <Fact name="Supplier cost">{mapping.cost ? formatMoney(mapping.cost) : 'Not recorded'}</Fact>
    <Fact name={mapping.status === 'legacy' ? 'Imported' : 'Drafted'}>{asTime(mapping.createdAt)}</Fact>
    {mapping.approvedAt && <Fact name="Approved">{asTime(mapping.approvedAt)}</Fact>}
    {mapping.retiredAt && <Fact name="Retired">
      {asTime(mapping.retiredAt)}{mapping.retireReason && ` · ${reasonLabel[mapping.retireReason as RetireReason] ?? mapping.retireReason}`}
    </Fact>}
  </dl>
}

const MappingPage = () => {
  const {id = ''} = useParams()
  const detail = useQuery({
    queryKey:mappingKey(id), queryFn:({signal}) => call<MappingDetail>(mappingPath(id), {signal}),
    gcTime:0, retry:false,
  })
  const reload = () => { void detail.refetch() }
  const {data} = detail
  const failure = detail.isError ? failureOf(detail.error) : undefined
  const gone = failure?.status === 404
  const denied = forbidden(detail.error)
  const mapping = data?.mapping
  return <section className="mq-suppliers" aria-labelledby="mapping-title">
    <div><Link className="mq-supplier-link" to="/suppliers">Back to Suppliers</Link></div>
    <Container className="mq-supplier-panel">
      <div className="mq-supplier-title">
        <Heading id="mapping-title" level="h1">{mapping && !denied && !gone ? `Mapping ${mapping.externalSku}` : 'Mapping'}</Heading>
        {mapping && !denied && !gone && <StatusBadge status={mapping.status} />}
      </div>
      {denied ? <Text role="alert">You do not have access to this mapping.</Text> :
        gone ? <Text role="alert">This mapping is not available.</Text> :
        !data ? (detail.isError ? <>
          <Text role="alert">This mapping could not be loaded.</Text>
          <div><Button size="small" variant="secondary" onClick={reload}>Try again</Button></div>
        </> : <Text role="status">Loading mapping…</Text>) : <>
          {detail.isError && <div className="mq-supplier-actions">
            <Text size="small" role="alert">The latest state could not be loaded. What you see may be out of date.</Text>
            <Button size="small" variant="secondary" onClick={reload}>Reload mapping</Button>
          </div>}
          <Facts mapping={data.mapping} />
          {data.mapping.status === 'approved' && data.mapping.linked === false &&
            <Text weight="plus">Retirement not finished. The stock link is already removed. Retire the mapping again to finish.</Text>}
          {data.mapping.status === 'retired' && (data.mapping.approvedAt || data.mapping.origin === 'legacy-import') &&
            <Text size="small" className="text-ui-fg-subtle">This supplier SKU stays reserved and cannot be drafted again.</Text>}
          {!data.canMap && <Text size="small" className="text-ui-fg-subtle">You can view this mapping but not change it.</Text>}
          <Actions mapping={data.mapping} canMap={data.canMap} reload={reload} />
        </>}
    </Container>
  </section>
}

export default MappingPage
