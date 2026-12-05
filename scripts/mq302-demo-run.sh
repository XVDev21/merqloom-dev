#!/usr/bin/env bash
set -euo pipefail
umask 077

state_dir=$(realpath -- "${1:?Pass the private MQ-302 scratch directory}")
for service in app postgres redis; do
  test "$(docker inspect "mq302-$service" --format '{{index .Config.Labels "merqloom.test"}} {{len .HostConfig.PortBindings}}')" = 'mq302 0'
done
test "$(docker inspect mq302-app --format '{{range .Mounts}}{{if eq .Destination "/run/mq302"}}{{.Source}}{{end}}{{end}}')" = "$state_dir"

fixture() {
  docker exec --env-file "$state_dir/proof.env" -e MQ302_DISPOSABLE=yes mq302-app node scripts/mq302-demo-fixture.mjs "$1"
}

browser() {
  docker exec mq302-app node /opt/mq302-playwright/playwright-cli.js -s=mq302 "$@"
}

stage() {
  node --input-type=module - "$state_dir" "$1" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const [dir, stage] = process.argv.slice(2)
const read = name => JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'))
const input = { stage, actors: read('actors'), order: stage === 'orders' ? undefined : read('order') }
const source = readFileSync('scripts/mq302-demo-browser.js', 'utf8')
writeFileSync(`${dir}/stage-${stage}.js`, source.replace('__DEMO_INPUT__', JSON.stringify(input)), { mode: 0o600, flag: 'wx' })
JS
  browser run-code --filename="/run/mq302/stage-$1.js" > "$state_dir/$1.log"
  node --input-type=module - "$state_dir/$1.log" <<'JS'
import { readFileSync } from 'node:fs'
const [header, result] = readFileSync(process.argv[2], 'utf8').split('\n')
if (header !== '### Result') throw new Error('Browser stage failed. Inspect the private log.')
console.log(JSON.stringify(JSON.parse(result)))
JS
}

fixture prepare
docker exec -d mq302-app sh -c 'cd apps/storefront; exec node --env-file=/run/mq302/storefront.env node_modules/next/dist/bin/next start -H 127.0.0.1 -p 18000 >/run/mq302/storefront.log 2>&1'
browser open --config=/run/mq302/playwright.json > "$state_dir/browser-open.log"
trap 'browser close > "$state_dir/browser-close.log"' EXIT

stage orders
fixture before-dispatch
for attempt in 1 2; do
  docker exec --env-file "$state_dir/proof.env" -e MQ203A_FIXTURE_ACTION=dispatch-scan mq302-app \
    sh -c 'cd apps/backend && pnpm exec medusa exec ./src/scripts/mq203a-routing-fixture.ts' > "$state_dir/dispatch-$attempt.log" 2>&1
done
fixture after-dispatch
stage accepted
fixture ship
stage shipped
