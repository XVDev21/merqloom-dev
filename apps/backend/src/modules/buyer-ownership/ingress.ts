// PREVIEW-BINDING: on the local preview, the internal buyer routes answer only a request whose TCP peer is a storefront container
// address inside the explicit Compose subnet, and not the subnet gateway. Host-port traffic (127.0.0.1:19000) reaches the backend
// from the gateway, so it is refused. The Host header is client-controlled and is never used. The subnet and gateway are explicit
// settings, not guesses; a missing or malformed value fails closed. Authentication still applies to every internal route.
import { bindingTargetFromEnv } from './target'

function ipv4ToInt(address: string): number | null {
  const parts = address.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    value = value * 256 + octet
  }
  return value >>> 0
}

function parseCidr(cidr: string | undefined): { network: number; mask: number } | null {
  const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/.exec(cidr ?? '')
  if (!match) return null
  const prefix = Number(match[2])
  const base = ipv4ToInt(match[1])
  if (base === null || prefix < 1 || prefix > 30) return null
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return { network: (base & mask) >>> 0, mask }
}

// Node reports an IPv4 peer on a dual-stack socket as ::ffff:a.b.c.d.
function peerIpv4(remoteAddress: string | undefined): number | null {
  if (!remoteAddress) return null
  return ipv4ToInt(remoteAddress.startsWith('::ffff:') ? remoteAddress.slice(7) : remoteAddress)
}

export function internalIngressAllowed(env: NodeJS.ProcessEnv, remoteAddress: string | undefined): boolean {
  if (bindingTargetFromEnv(env) !== 'local-preview') return true
  const subnet = parseCidr(env.MERQLOOM_BUYER_INTERNAL_SUBNET)
  const gateway = ipv4ToInt(env.MERQLOOM_BUYER_INTERNAL_GATEWAY ?? '')
  const peer = peerIpv4(remoteAddress)
  if (!subnet || gateway === null || peer === null) return false
  // The gateway must sit inside the subnet: a gateway outside it would make the refusal meaningless, so it is refused as malformed.
  if ((gateway & subnet.mask) >>> 0 !== subnet.network) return false
  if ((peer & subnet.mask) >>> 0 !== subnet.network) return false
  return peer !== gateway
}
