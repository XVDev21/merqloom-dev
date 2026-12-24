import { Button, Input, Label, RadioGroup, Select, Text } from '@medusajs/ui'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { call, mappingRoute, request, send } from './api'
import type { Currency, MappingView } from './mapping-types'
import { currencies, draftBody, keyedAction, type DraftBody, type Keyed } from './mapping-view'
import { useWrite, WriteStatus } from './writes'

type VariantHit = { id:string; title:string | null; sku:string | null; product?:{title?:string | null} | null }

// Native Admin variant search. The mapping routes alone decide whether a variant is available.
function VariantPicker({value, choose, invalid}: {value:string; choose:(id:string)=>void; invalid:boolean}) {
  const [text, setText] = useState('')
  const [term, setTerm] = useState('')
  const hits = useQuery({
    queryKey:['supplier-variant-search', term], enabled:!!term,
    queryFn:({signal}) => request<{variants:VariantHit[]}>(
      `/admin/product-variants?q=${encodeURIComponent(term)}&limit=10&fields=id,title,sku,product.title`, {signal}),
    gcTime:0, retry:false,
  })
  function search() {
    const next = text.trim()
    if (!next) return
    choose('')
    if (next === term) void hits.refetch()
    else setTerm(next)
  }
  return <fieldset className="mq-supplier-field" aria-describedby={invalid ? 'mapping-variant-error' : undefined}>
    <legend>Variant</legend>
    <div className="mq-supplier-search">
      <Input id="mapping-variant-search" type="search" size="small" aria-label="Find a variant by title or SKU" value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); search() } }} />
      <Button type="button" size="small" variant="secondary" onClick={search}>Find variant</Button>
    </div>
    {hits.isFetching && <Text size="small" role="status">Searching…</Text>}
    {hits.isError && !hits.isFetching && <Text size="small" role="alert">Variants could not be searched. Try again.</Text>}
    {hits.data && !hits.data.variants.length && <Text size="small" role="status">No variants match “{term}”.</Text>}
    {!!hits.data?.variants.length && <RadioGroup value={value} onValueChange={choose} aria-label="Matching variants">
      {hits.data.variants.map(variant => <div key={variant.id} className="mq-supplier-choice">
        <RadioGroup.Item value={variant.id} id={`variant-${variant.id}`} />
        <Label htmlFor={`variant-${variant.id}`} size="small">
          {[variant.product?.title, variant.title].filter(Boolean).join(' · ') || 'Untitled variant'} · {variant.sku ?? 'no SKU'}
        </Label>
      </div>)}
    </RadioGroup>}
  </fieldset>
}

const invalidText = {
  supplier:'Choose a supplier.',
  sku:'Enter the supplier’s SKU.',
  variant:'Find and choose a variant.',
  amount:'Enter an amount such as 12.50, with at most two decimal places.',
}
const fieldId = {supplier:'mapping-supplier', sku:'mapping-sku', variant:'mapping-variant-search', amount:'mapping-cost'}

export function DraftForm({sources}: {sources:{id:string; name:string}[]}) {
  const navigate = useNavigate()
  const action = useRef<Keyed | null>(null)
  const [supplierId, setSupplierId] = useState(sources.length === 1 ? sources[0].id : '')
  const [externalSku, setExternalSku] = useState('')
  const [variantId, setVariantId] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState<Currency>('USD')
  const [invalid, setInvalid] = useState<keyof typeof invalidText>()
  const write = useWrite({
    send:({body, key}:{body:DraftBody; key:string}) => call<{mapping:MappingView}>('mappings', send({...body, idempotencyKey:key})),
    intent:() => ({type:'draft'}),
    saved:'Draft created.',
    done:mapping => { action.current = null; navigate(mappingRoute(mapping.id)) },
  })
  // An edit ends the last attempt's message; the key stays unless the body really differs.
  const edit = <T,>(set:(value:T)=>void) => (value:T) => { set(value); setInvalid(undefined); write.clear() }

  function submit(event:FormEvent) {
    event.preventDefault()
    const result = draftBody({supplierId, externalSku, variantId, amount, currency})
    if ('invalid' in result) {
      setInvalid(result.invalid)
      document.getElementById(fieldId[result.invalid])?.focus()
      return
    }
    action.current = keyedAction(action.current, result.body, () => crypto.randomUUID())
    write.run({body:result.body, key:action.current.key})
  }
  const error = (field:keyof typeof invalidText) => invalid === field &&
    <Text id={`mapping-${field}-error`} size="small" className="text-ui-fg-error" role="alert">{invalidText[field]}</Text>

  return <details className="mq-supplier-disclosure">
    <summary>New mapping</summary>
    <form onSubmit={submit} className="mq-supplier-form" aria-busy={write.pending} noValidate>
      <div className="mq-supplier-field">
        <Label htmlFor="mapping-supplier" size="small" weight="plus">Supplier</Label>
        <Select size="small" value={supplierId} onValueChange={edit(setSupplierId)}>
          <Select.Trigger id="mapping-supplier" aria-invalid={invalid === 'supplier'}><Select.Value placeholder="Choose a supplier" /></Select.Trigger>
          <Select.Content>{sources.map(source => <Select.Item key={source.id} value={source.id}>{source.name}</Select.Item>)}</Select.Content>
        </Select>
        {error('supplier')}
      </div>
      <div className="mq-supplier-field">
        <Label htmlFor="mapping-sku" size="small" weight="plus">Supplier SKU</Label>
        <Input id="mapping-sku" size="small" value={externalSku} aria-invalid={invalid === 'sku'} autoComplete="off" spellCheck={false}
          onChange={event => edit(setExternalSku)(event.target.value)} />
        {error('sku')}
      </div>
      <VariantPicker value={variantId} choose={edit(setVariantId)} invalid={invalid === 'variant'} />
      {error('variant')}
      <CostFields idPrefix="mapping-cost" label="Supplier cost (optional until approval)" amount={amount} currency={currency}
        invalid={invalid === 'amount'} setAmount={edit(setAmount)} setCurrency={edit(setCurrency)} />
      {error('amount')}
      <Button type="submit" size="small" aria-disabled={write.pending}>Create draft</Button>
      <WriteStatus write={write} pendingText="Creating the draft…" retryLabel="Retry create">
        {write.outcome?.kind === 'rejected' && write.outcome.mapping &&
          <Link className="mq-supplier-link" to={mappingRoute(write.outcome.mapping.id)}>
            Open the mapping for {write.outcome.mapping.externalSku}
          </Link>}
      </WriteStatus>
    </form>
  </details>
}

export function CostFields({idPrefix, label, amount, currency, invalid, setAmount, setCurrency}: {
  idPrefix:string; label:string; amount:string; currency:Currency; invalid:boolean
  setAmount:(value:string)=>void; setCurrency:(value:Currency)=>void
}) {
  return <div className="mq-supplier-field">
    <Label htmlFor={idPrefix} size="small" weight="plus">{label}</Label>
    <div className="mq-supplier-search">
      <Input id={idPrefix} size="small" inputMode="decimal" autoComplete="off" value={amount} aria-invalid={invalid}
        aria-describedby={`${idPrefix}-hint`} onChange={event => setAmount(event.target.value)} />
      <Select size="small" value={currency} onValueChange={value => setCurrency(value as Currency)}>
        <Select.Trigger aria-label="Cost currency" className="mq-supplier-currency"><Select.Value /></Select.Trigger>
        <Select.Content>{currencies.map(code => <Select.Item key={code} value={code}>{code}</Select.Item>)}</Select.Content>
      </Select>
    </div>
    <Text id={`${idPrefix}-hint`} size="small" className="text-ui-fg-subtle">What the supplier charges for one, in their currency. Never converted.</Text>
  </div>
}
