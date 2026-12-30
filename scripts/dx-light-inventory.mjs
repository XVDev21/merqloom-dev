// DX-LIGHT visual QA, offline: the storefront's page routes, read from the App Router folders. Lane Q. Reads the repository only.
// Route groups such as (access) and (merchant) are not part of the URL and are dropped. Dynamic segments stay as written.
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = ['apps', 'storefront', 'src', 'app']

// Every page.tsx under the app folder, as a URL path, sorted and without duplicates.
export function routes(root) {
  const base = path.join(root, ...appDir)
  const found = []
  const walk = (dir, segments) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith('(') && entry.name.endsWith(')')) walk(path.join(dir, entry.name), segments)
        else walk(path.join(dir, entry.name), [...segments, entry.name])
      } else if (entry.name === 'page.tsx') {
        found.push('/' + segments.join('/'))
      }
    }
  }
  walk(base, [])
  return [...new Set(found.map(route => route.replace(/\/$/, '') || '/'))].sort()
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
  process.stdout.write(JSON.stringify(routes(root), null, 2) + '\n')
}
