'use client'

import ActionIcon from '../../components/action-icon'
import { useActionState, useState } from 'react'
import { submitShopName, type ShopNameFeedback } from '../actions'
import styles from '../merchant.module.css'

export default function ShopNameForm({name,revision,editing}:{name:string | null;revision:number;editing:boolean}) {
  const [feedback,submit,pending] = useActionState<ShopNameFeedback,FormData>(
    submitShopName,{},name === null && !editing ? '/onboarding' : '/onboarding?edit=1',
  )
  const [input,setInput] = useState<string>()
  const invalid = feedback.error === 'invalid'
  return <form action={submit} className={styles.nameForm}>
    <label htmlFor="shop-name">Shop name</label>
    <input id="shop-name" name="name" value={input ?? feedback.input ?? name ?? ''}
      onChange={event=>setInput(event.target.value)} minLength={2} maxLength={80} required
      aria-invalid={invalid || undefined} aria-describedby={invalid ? 'name-guidance name-error' : 'name-guidance'} />
    <small id="name-guidance">Use 2 to 80 characters.</small>
    <input type="hidden" name="revision" value={feedback.revision ?? revision} />
    {feedback.error && <p id="name-error" role="alert">
      {invalid ? 'Enter a shop name using 2 to 80 characters.'
        : feedback.error === 'service' ? 'We couldn’t confirm the save. Try again to check and save this name.'
        : <>The saved name changed to <strong>{feedback.currentName}</strong>. Your edit is still here if you want to save it.</>}
    </p>}
    <button className={styles.primary} disabled={pending}>
      <span className={styles.buttonWidth} aria-hidden="true"><ActionIcon name="save"/>{name === null ? 'Save and continue' : 'Save shop name'}</span>
      <span className={styles.buttonLabel} aria-live="polite"><ActionIcon name="save"/>{pending ? 'Saving…' : name === null ? 'Save and continue' : 'Save shop name'}</span>
    </button>
  </form>
}
