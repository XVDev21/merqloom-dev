'use client'

import ActionIcon from '../../components/action-icon'
import { useState, type FormEvent } from 'react'
import PendingButton from '../pending-button'
import styles from '../store.module.css'
import { checkoutFields, checkoutInput, fieldLabels, invalidFields, type CheckoutField, type CheckoutInput } from './validation'

export default function CheckoutForm({ initialInvalid, initialValues, accountEmail, testMode = false }: { initialInvalid: CheckoutField[]; initialValues: Partial<CheckoutInput>; accountEmail?: string; testMode?: boolean }) {
  const [invalid, setInvalid] = useState(initialInvalid)
  function validate(event: FormEvent<HTMLFormElement>) {
    const errors = invalidFields(checkoutInput(new FormData(event.currentTarget)))
    if (errors.length) {
      event.preventDefault()
      setInvalid(errors)
      document.getElementById(errors[0])?.focus()
    }
  }
  return <>
    {invalid.length > 0 && <div className={styles.error} role="alert"><p>Please correct the marked fields.</p>
      <ul>{invalid.map(name => <li key={name}><a href={`#${name}`}>{fieldLabels[name][0]}</a></li>)}</ul>
    </div>}
    <form className={styles.checkoutForm} action="/store/checkout/action" method="post" noValidate onSubmit={validate}>
      <h2>Contact and delivery details</h2><p>{testMode ? 'Use test contact details and an address in the Philippines.' : 'Enter your contact details and an address in the Philippines.'}</p><input type="hidden" name="action" value="prepare" />
      {checkoutFields.map(name => {
        const [label, message] = fieldLabels[name]
        return <div className={styles.field} key={name}>
          <label htmlFor={name}>{label}</label>
          <input id={name} name={name} type={name === 'email' ? 'email' : 'text'} autoComplete="off" maxLength={120} defaultValue={name === 'email' && accountEmail ? accountEmail : initialValues[name] ?? ''} readOnly={name === 'email' && Boolean(accountEmail)} aria-invalid={invalid.includes(name) || undefined} aria-describedby={invalid.includes(name) ? `${name}-error` : undefined} autoFocus={name === initialInvalid[0]} onChange={() => setInvalid(current => current.filter(field => field !== name))} required />
          {invalid.includes(name) && <p id={`${name}-error`} className={styles.fieldError}>{message}</p>}
        </div>
      })}
      <p>Country: Philippines</p><p>Review the total before placing your order.</p>
      <PendingButton pending="Preparing…" icon={<ActionIcon name="orders"/>}>Review order</PendingButton>
    </form>
  </>
}
