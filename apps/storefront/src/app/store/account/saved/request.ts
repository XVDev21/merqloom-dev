import type { SavedQuery } from '../ownership'

// B1: the only request shapes the saved route accepts. Anything else is null.
const handle = /^[a-z0-9-]{1,128}$/

export function parseSavedRequest(raw: unknown): SavedQuery | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const keys = Object.keys(value).sort().join()
  if (value.action === 'read' && keys === 'action') return { purpose: 'saved' }
  if (value.action === 'remove' && keys === 'action,handle' && typeof value.handle === 'string' && handle.test(value.handle)) return { purpose: 'saved-remove', handle: value.handle }
  if (value.action === 'merge' && keys === 'action,handles' && Array.isArray(value.handles) && value.handles.length >= 1 && value.handles.length <= 200 &&
    value.handles.every(item => typeof item === 'string' && handle.test(item))) return { purpose: 'saved-merge', handles: [...new Set(value.handles as string[])] }
  return null
}
