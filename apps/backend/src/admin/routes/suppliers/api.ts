import type { Failure } from './mapping-view'
import type { MappingView } from './mapping-types'

export class RequestFailed extends Error {
  constructor(readonly status:number, readonly code?:string, readonly mapping?:MappingView) { super('Supplier request failed.') }
}

export async function request<T>(url:string, options:RequestInit = {}):Promise<T> {
  const response = await fetch(url, {credentials:'same-origin', cache:'no-store', ...options})
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw new RequestFailed(response.status, result?.error?.code ?? result?.run?.error?.code, result?.mapping)
  return result
}

export const call = <T>(path:string, options?:RequestInit) => request<T>(`/admin/supplier/${path}`, options)

export const send = (body:unknown):RequestInit => ({method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})

// A request that never got an answer has no status.
export const failureOf = (error:unknown):Failure => error instanceof RequestFailed
  ? {status:error.status, code:error.code, mapping:error.mapping}
  : {status:0}

export const forbidden = (error:unknown) => error instanceof RequestFailed && [401, 403].includes(error.status)

export const mappingsKey = ['supplier-mappings']
export const exceptionsKey = ['supplier-exceptions']
export const allMappingKeys = ['supplier-mapping']
export const mappingKey = (id:string) => [...allMappingKeys, id]
export const mappingPath = (id:string) => `mappings/${encodeURIComponent(id)}`
export const mappingRoute = (id:string) => `/suppliers/mappings/${encodeURIComponent(id)}`
