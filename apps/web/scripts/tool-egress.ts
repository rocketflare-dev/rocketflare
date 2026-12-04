/**
 * `tsx scripts/tool-egress.ts` (from `apps/web`) — call every unit's `tools(ctx)` with the stub
 * context and print, as ONE JSON document on stdout, each tool's `egress` / `readsContent`, every
 * unit that could not be read (`src/api/services/ai/tools/egress.ts`) and the governance
 * findings — the trifecta and each agent's `maxAutonomy` (`src/api/services/agents/inventory.ts`).
 * `pnpm plugin check` runs this, fails each tool without `egress` and warns on each governance
 * finding.
 *
 * The app's entry: it reads the app's units and agents and hands them to the report
 * (`packages/kit-tools/src/dev/tool-egress.ts`), which imports neither.
 *
 * Everything else the builders log goes to stderr, so stdout stays the one document. Exit 0
 * whatever it finds (the findings are the caller's to raise); 1 only if the check itself crashed.
 */
for (const level of ['log', 'info', 'warn', 'debug'] as const) {
  console[level] = (...args: unknown[]) => console.error(...args)
}

try {
  // Imported after the redirect above, so nothing the app logs as it loads reaches stdout.
  const { toolEgressReport } = await import('@rocketflare/kit-tools/dev/tool-egress')
  const { agentDirectory } = await import('../src/api/services/agents/registry')
  const { kit } = await import('../src/kit')
  const report = await toolEgressReport({
    units: kit.units,
    contracts: kit.contracts,
    config: kit.config,
    agents: agentDirectory,
  })
  process.stdout.write(`${JSON.stringify(report)}\n`)
} catch (err) {
  console.error(err)
  process.exitCode = 1
}

// A module, so the top-level await above is allowed.
export {}
