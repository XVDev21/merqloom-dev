import { Button, Text } from '@medusajs/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { allMappingKeys, exceptionsKey, failureOf, mappingsKey } from './api'
import type { MappingView } from './mapping-types'
import { settledOutcome, writeOutcome, type Intent, type Outcome } from './mapping-view'

// One write: its own mutation, one delivery at a time, and a plain outcome. A retry resends the same variables,
// so it carries the same idempotency key or observed revision.
export function useWrite<V>({send, intent, saved, done}: {
  send:(variables:V)=>Promise<{mapping:MappingView}>
  intent:(variables:V)=>Intent
  saved:string
  done?:(mapping:MappingView)=>void
}) {
  const queryClient = useQueryClient()
  const working = useRef(false)
  const [outcome, setOutcome] = useState<Outcome & {intent:Intent}>()
  // Every open mapping is read again: an adopted one is known by two IDs.
  const refresh = () => {
    void queryClient.invalidateQueries({queryKey:allMappingKeys})
    void queryClient.invalidateQueries({queryKey:mappingsKey})
    void queryClient.invalidateQueries({queryKey:exceptionsKey})
  }
  const mutation = useMutation({
    mutationFn:send,
    onSuccess:({mapping}, variables) => {
      setOutcome({kind:'landed', message:saved, mapping, intent:intent(variables)})
      done?.(mapping)
      refresh()
    },
    onError:(error:unknown, variables) => {
      const intended = intent(variables)
      const result = writeOutcome(failureOf(error), intended)
      setOutcome({...result, intent:intended})
      if (result.kind === 'landed' && result.mapping) done?.(result.mapping)
      refresh()
    },
    onSettled:() => { working.current = false },
  })
  function run(variables:V) {
    if (working.current) return
    working.current = true
    setOutcome(undefined)
    mutation.mutate(variables)
  }
  return {
    run, outcome, pending:mutation.isPending, clear:useCallback(() => setOutcome(undefined), []),
    retry:() => { if (mutation.variables !== undefined) run(mutation.variables) },
  }
}

// The message takes focus when it appears, because the control that was used may be gone.
const focusOnArrival = (node:HTMLDivElement | null) => { node?.focus() }

export function WriteStatus({write, pendingText, retryLabel = 'Retry', reload, current, children}: {
  write:{pending:boolean; outcome?:Outcome & {intent:Intent}; retry:()=>void}
  pendingText:string
  retryLabel?:string
  reload?:()=>void
  current?:MappingView
  children?:ReactNode
}) {
  const {pending} = write
  if (pending) return <Text size="small" role="status">{pendingText}</Text>
  if (!write.outcome) return null
  const outcome = settledOutcome(write.outcome, write.outcome.intent, current)
  return <div className="mq-supplier-outcome" tabIndex={-1} ref={focusOnArrival} data-outcome={outcome.kind}>
    <Text size="small" role={outcome.kind === 'landed' ? 'status' : 'alert'}>{outcome.message}</Text>
    {outcome.kind === 'unconfirmed' && <Button type="button" size="small" variant="secondary" onClick={write.retry}>{retryLabel}</Button>}
    {outcome.kind === 'conflict' && reload && <Button type="button" size="small" variant="secondary" onClick={reload}>Reload mapping</Button>}
    {children}
  </div>
}
