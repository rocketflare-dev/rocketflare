#!/usr/bin/env node
/** `pnpm test:db:up`: the test Postgres is up after it, one already running or the compose file's. */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openTestPostgres } from '../src/gate/test-server.mjs'

const opened = await openTestPostgres(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
)
if ('problem' in opened) {
  console.error(`✖ pnpm test:db:up: ${opened.problem}`)
  process.exit(1)
}
for (const line of opened.lines) console.log(`· ${line}`)
