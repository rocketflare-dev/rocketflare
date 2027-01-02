#!/usr/bin/env node
/**
 * `pnpm mcp:conformance` — the official MCP conformance suite (`@modelcontextprotocol/conformance`,
 * pinned in the root devDependencies) against the remote MCP client of `kit-integrations`, the
 * client under test being `apps/web/tests/kit-only/fixtures/mcp-conformance-client.ts`.
 *
 *   pnpm mcp:conformance                       # every client scenario, at every revision below
 *   pnpm mcp:conformance --spec-version 2026-07-28
 *
 * Each revision runs the suite's `all` client scenarios (core, auth, the extensions and the
 * back-compat ones) at that revision's wire: 2026-07-28 is the modern era, the 2025 revisions the
 * era the client falls back to. Known failures are `scripts/mcp-conformance-baseline.yml`, each with
 * its reason: one not listed fails the run, and so does a listed one that passes. Offline once
 * installed: the suite's servers listen on localhost. Kit-only, run by
 * `apps/web/tests/kit-only/mcp-conformance.test.ts`. Exit 0 every revision passed, 1 otherwise.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export const MCP_CONFORMANCE_REVISIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26']
const bin = name => join(root, 'node_modules', '.bin', name)
const client = join(root, 'apps/web/tests/kit-only/fixtures/mcp-conformance-client.ts')
const baseline = join(root, 'scripts/mcp-conformance-baseline.yml')

/** Run one revision; resolves `{ ok, output }`. Revisions may run at once: each has its own ports. */
export async function runConformance(revision) {
  // The suite may write results under its working directory: a scratch one, removed after.
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-conformance-'))
  try {
    const child = spawn(
      bin('conformance'),
      [
        'client',
        '--command',
        `${bin('tsx')} ${client}`,
        '--suite',
        'all',
        '--spec-version',
        revision,
        '--expected-failures',
        baseline,
        // A scenario takes seconds. `sse-retry`, a known failure, waits its whole limit out (30 s unset).
        '--timeout',
        '10000',
      ],
      { cwd, timeout: 180_000, env: { ...process.env, NO_COLOR: '1' } }
    )
    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.stderr.on('data', chunk => (output += chunk))
    const code = await new Promise(resolve => {
      child.on('close', resolve)
      child.on('error', () => resolve(1))
    })
    return { ok: code === 0, output }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

if (isEntry(import.meta.url)) {
  const at = process.argv.indexOf('--spec-version')
  const revisions = at >= 0 ? [process.argv[at + 1]] : MCP_CONFORMANCE_REVISIONS
  let failed = 0
  const runs = await Promise.all(revisions.map(runConformance))
  for (const [i, { ok, output }] of runs.entries()) {
    const revision = revisions[i]
    const summary = output.slice(output.indexOf('=== SUITE SUMMARY ==='))
    console.log(`\n## ${revision}\n${summary.trim()}`)
    if (!ok) failed++
  }
  console.log(failed ? `\n✖ mcp:conformance: ${failed} revision(s) failed` : '\n✔ mcp:conformance')
  process.exit(failed ? 1 : 0)
}
