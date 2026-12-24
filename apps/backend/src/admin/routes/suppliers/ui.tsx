import { Badge, Button, Container, Heading } from '@medusajs/ui'
import type { ComponentProps, ReactNode } from 'react'
import type { MappingStatus } from './mapping-types'
import { statusLabel } from './mapping-view'

const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short'})
export const asTime = (value:string) => <time dateTime={value}>{dateFormat.format(new Date(value))}</time>

export function Panel({title, id, children}: {title:string; id?:string; children:ReactNode}) {
  return <Container className="mq-supplier-panel" id={id} tabIndex={id ? -1 : undefined}>
    <Heading level="h2">{title}</Heading>{children}
  </Container>
}

export function Pagination({offset, next, change, working, name, size = 12}: {
  offset:number; next:number | null; change:(value:number)=>void; working:boolean; name:string; size?:number
}) {
  if (!offset && next === null) return null
  return <div className="mq-supplier-actions" role="group" aria-label={`${name} pages`}>
    <Button variant="secondary" size="small" disabled={!offset || working} onClick={() => change(Math.max(0, offset - size))}>Previous</Button>
    <Button variant="secondary" size="small" disabled={next === null || working} onClick={() => {if (next !== null) change(next)}}>Next</Button>
  </div>
}

const statusColor:Record<MappingStatus, ComponentProps<typeof Badge>['color']> =
  {legacy:'orange', draft:'blue', approved:'green', retired:'grey'}

export function StatusBadge({status}: {status:MappingStatus}) {
  return <Badge size="2xsmall" color={statusColor[status]}>{statusLabel[status]}</Badge>
}
