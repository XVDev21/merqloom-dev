// PREVIEW-BINDING: on the local preview, the internal buyer routes answer only a request addressed to the Compose service name.
// A host-port request (127.0.0.1:19000) is refused before any work. This is a routing guard, not authentication: every internal
// route still needs its signed assertion. The stronger control is that the owner's override does not publish the backend port.
import { bindingTargetFromEnv } from './target'

export function internalIngressAllowed(env: NodeJS.ProcessEnv, hostHeader: string | undefined): boolean {
  if (bindingTargetFromEnv(env) !== 'local-preview') return true
  const expected = env.MERQLOOM_BUYER_INTERNAL_HOST
  return Boolean(expected) && hostHeader === expected
}
