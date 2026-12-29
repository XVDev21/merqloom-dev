// C1-EDIT-1 · the browser run's staged stack. Plans and builds docker commands; it runs nothing by itself. Each stage stands
// alone and is asserted against the 3200 MiB runtime admission. Builds are serialized, and the build worker is stopped before the
// migrate-seed stage, which is stopped before runtime. Every resource carries the per-run label, so cleanup selects only this run.

export const RUNTIME_ADMISSION_MIB = 3200

// Memory caps in MiB, decided by Astra (browser budget decision). Measured peaks are not recorded yet; the first supervised
// calibration records RSS, peak and OOM evidence for each service.
export const services = {
  postgres: { image: 'postgres:16-alpine', memory: 448, alias: 'postgres' },
  redis: { image: 'redis:7-alpine', memory: 64, alias: 'redis' },
  medusa: { memory: 1024, alias: 'backend', needs: ['postgres', 'redis'] },
  storefront: { memory: 512, alias: 'storefront', needs: ['medusa'] },
  browser: { memory: 1024, alias: 'browser', needs: ['storefront'] },
  // The synthetic buyer issuer, in runtime: the bare node HTTPS stub, which idles well under 128 MiB. Runtime is exactly the
  // approved 3200 MiB: 448 + 64 + 1024 + 128 + 512 + 1024. Postgres 448 keeps its default 128 MB shared_buffers inside the cap;
  // Redis 64 holds only session and lock keys. These are cgroup caps only; no service config is written for them.
  issuer: { memory: 128, alias: 'buyer.example.test' },
  builder: { memory: 2500, alias: 'builder' },
  runner: { memory: 2500, alias: 'runner' },
}

// The staged order. The build stage and the migrate-seed stage never run beside runtime; builder is never in runtime.
export const stages = [
  { name: 'build', serialized: true, services: ['builder'] },
  { name: 'migrate-seed', services: ['runner', 'postgres', 'redis'] },
  { name: 'runtime', services: ['postgres', 'redis', 'medusa', 'issuer', 'storefront', 'browser'] },
]

// The peak of one stage: the sum of the caps of every service it runs at once, helpers included.
export function stagePeak(stage) {
  return stage.services.reduce((sum, name) => {
    const service = services[name]
    if (!service) throw new Error(`stage ${stage.name} names unknown service ${name}`)
    return sum + service.memory
  }, 0)
}

// Refuses any stage over the admission, a service in the wrong stage, or a stage that keeps the build worker alive.
export function assertStages(list = stages, admission = RUNTIME_ADMISSION_MIB) {
  for (const stage of list) {
    const peak = stagePeak(stage)
    if (peak > admission) throw new Error(`stage ${stage.name} peaks at ${peak} MiB, over the ${admission} MiB admission`)
  }
  const runtime = list.find(stage => stage.name === 'runtime')
  if (!runtime) throw new Error('no runtime stage')
  if (runtime.services.includes('builder') || runtime.services.includes('runner')) {
    throw new Error('the build worker and the migration runner must be stopped before runtime')
  }
  const order = list.map(stage => stage.name)
  if (order.indexOf('build') > order.indexOf('migrate-seed') || order.indexOf('migrate-seed') > order.indexOf('runtime')) {
    throw new Error('stages must run build, then migrate-seed, then runtime')
  }
  return { peaks: Object.fromEntries(list.map(stage => [stage.name, stagePeak(stage)])), admission }
}

// Start order inside a stage: every service after the services it needs in the same stage.
export function startOrder(stage) {
  const names = new Set(stage.services)
  const order = []
  const state = new Map()
  const visit = name => {
    if (!names.has(name)) return
    if (state.get(name) === 'done') return
    if (state.get(name) === 'busy') throw new Error(`dependency cycle through ${name}`)
    state.set(name, 'busy')
    for (const need of services[name].needs ?? []) visit(need)
    state.set(name, 'done')
    order.push(name)
  }
  for (const name of stage.services) visit(name)
  return order
}

// Labels every resource of one run carries. Cleanup selects on the run label only.
export function labels(namespace, run) {
  if (!/^c1e[a-z0-9]*-[a-z0-9-]{1,22}$/.test(namespace)) throw new Error('the namespace must look like c1e-q')
  if (!/^[a-f0-9]{16}$/.test(run)) throw new Error('the run id must be 16 hex characters')
  return [`merqloom.c1-edit=${namespace}`, `merqloom.c1-edit-run=${run}`]
}

// Docker argument lists for one stage's services: internal network only, memory capped, labelled. Nothing is executed here.
export function serviceArgs(stage, { namespace, run, network, images }) {
  const label = labels(namespace, run)
  return startOrder(stage).map(name => {
    const service = services[name]
    const image = images[name]
    if (!image) throw new Error(`no pinned image for ${name}`)
    const args = ['run', '--detach', '--name', `${namespace}-${name}-${run.slice(0, 8)}`, '--network', network,
      '--network-alias', service.alias, '--memory', `${service.memory}m`, '--memory-swap', `${service.memory}m`]
    for (const entry of label) args.push('--label', entry)
    return [...args, image]
  })
}

// The browser image recipe, matching the project's existing runners: the deps image, Debian chromium and the pinned CLI.
export function browserRecipe(depsImage) {
  if (!/^[\w./:@-]+$/.test(depsImage)) throw new Error('the deps image reference looks wrong')
  return [
    `FROM ${depsImage}`,
    'RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
    'RUN npm install --global @playwright/cli@0.1.24',
    'WORKDIR /work',
    `RUN mkdir -p .playwright scripts out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
  ].join('\n')
}
