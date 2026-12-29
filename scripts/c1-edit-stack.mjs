// C1-EDIT-1 · the browser run's stack plan. PLAN ONLY: this module describes the containers, caps, labels, start order and
// budget. It creates nothing; a supervised run is a separate step that Astra admits. Every service carries the per-run label so
// cleanup can take exactly this run's resources.
export const MiB = 1

// Memory caps in MiB. The browser and the storefront are caps to measure against, not measured figures: the first supervised
// run must record real peaks before any admission is widened.
export const services = [
  { name: 'postgres', image: 'postgres:16-alpine', memory: 512, alias: 'postgres' },
  { name: 'redis', image: 'redis:7-alpine', memory: 128, alias: 'redis' },
  { name: 'backend', image: 'merqloom-c1-matrix-deps', memory: 1536, alias: 'backend', needs: ['postgres', 'redis'] },
  { name: 'storefront', image: 'merqloom-c1-matrix-deps', memory: 1024, alias: 'storefront', needs: ['backend'] },
  { name: 'browser', image: 'mcr.microsoft.com/playwright', memory: 1536, alias: 'browser', needs: ['storefront'] },
]

// The order a run starts services in: every service after the ones it needs. Throws on a cycle or an unknown dependency.
export function startOrder(list = services) {
  const byName = new Map(list.map(service => [service.name, service]))
  const order = []
  const state = new Map()
  const visit = name => {
    const service = byName.get(name)
    if (!service) throw new Error(`unknown service ${name}`)
    if (state.get(name) === 'done') return
    if (state.get(name) === 'busy') throw new Error(`dependency cycle through ${name}`)
    state.set(name, 'busy')
    for (const need of service.needs ?? []) visit(need)
    state.set(name, 'done')
    order.push(name)
  }
  for (const service of list) visit(service.name)
  return order
}

// The total of the caps, in MiB, against an explicit admission. A plan over its admission is refused, not trimmed.
export function budget(list, admissionMiB) {
  const total = list.reduce((sum, service) => sum + service.memory, 0)
  if (total > admissionMiB) throw new Error(`the caps total ${total} MiB, over the admission of ${admissionMiB} MiB`)
  return { totalMiB: total, admissionMiB, headroomMiB: admissionMiB - total }
}

// Labels every resource of one run carries. Cleanup selects on the run label only.
export function labels(namespace, run) {
  if (!/^c1e[a-z0-9]*-[a-z0-9-]{1,22}$/.test(namespace)) throw new Error('the namespace must look like c1e-q')
  if (!/^[a-f0-9]{16}$/.test(run)) throw new Error('the run id must be 16 hex characters')
  return [`merqloom.c1-edit=${namespace}`, `merqloom.c1-edit-run=${run}`]
}

// Cleanup removes in reverse start order, so dependants go first.
export function cleanupOrder(list = services) {
  return [...startOrder(list)].reverse()
}
