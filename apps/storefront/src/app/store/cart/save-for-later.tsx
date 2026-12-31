'use client'
// Milestone B section 3: keep the product in the saved list, then remove the line with the cart's own remove form. If saving
// fails nothing is removed; if removal fails the product stays saved and the cart says why.
import { useRef, useState, useSyncExternalStore } from 'react'
import ActionIcon from '../../components/action-icon'
import { saveForLater } from '../catalog-favorites'
import view from '../transaction.module.css'

const never = () => () => {}

export default function SaveForLater({ handle, lineId, name }: { handle: string; lineId: string; name: string }) {
  // It needs script (the device list), so nothing dead is shown without it.
  const ready = useSyncExternalStore(never, () => true, () => false)
  const form = useRef<HTMLFormElement>(null)
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle')
  if (!ready) return null
  return <form ref={form} data-later="" action="/store/cart/action" method="post">
    <input type="hidden" name="action" value="remove" /><input type="hidden" name="line_id" value={lineId} />
    <button type="button" disabled={state === 'saving'} onClick={async () => {
      setState('saving')
      if (await saveForLater(handle)) form.current?.submit()
      else setState('failed')
    }}><ActionIcon name="heart" />{state === 'saving' ? 'Saving…' : 'Save for later'}<span className={view.srOnly}> {name}</span></button>
    {state === 'failed' && <p role="alert">We couldn’t save this item. Your cart has not changed.</p>}
  </form>
}
