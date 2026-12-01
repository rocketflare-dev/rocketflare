/**
 * `pnpm web tool:egress` — call every unit's `tools(ctx)` with the stub context and print, as ONE
 * JSON document on stdout, each tool's `egress` / `readsContent`, every unit that could not be
 * read (`src/api/services/ai/tools/egress.ts`) and the governance findings — the trifecta and
 * each agent's `maxAutonomy` (`src/api/services/agents/inventory.ts`). `pnpm plugin check` runs
 * this, fails each tool without `egress` and warns on each governance finding.
 *
 * Everything else the builders log goes to stderr, so stdout stays the one document. Exit 0
 * whatever it finds (the findings are the caller's to raise); 1 only if the check itself crashed.
 */
for (const level of ['log', 'info', 'warn', 'debug'] as const) {
  console[level] = (...args: unknown[]) => console.error(...args)
}

try {
  const { readToolEgress, stubToolContext } = await import('../src/api/services/ai/tools/egress')
  const { installedToolUnits } = await import('../src/api/services/ai/tools/tool-units')
  const { buildInventory, governanceFindings } = await import(
    '../src/api/services/agents/inventory'
  )
  // The script is its own entry: it reads the app's agents and units here and hands them to the kit.
  const { agentDirectory } = await import('../src/api/services/agents/registry')
  const { kit } = await import('../src/kit')
  const report = await readToolEgress(installedToolUnits(kit.units), stubToolContext(kit.units))
  // The trifecta and each agent's `maxAutonomy`, over the same values (`inventory.ts`).
  const governance = governanceFindings(
    await buildInventory({ agents: agentDirectory, units: kit.units })
  )
  process.stdout.write(`${JSON.stringify({ ...report, governance })}\n`)
} catch (err) {
  console.error(err)
  process.exitCode = 1
}

// A module, so the top-level await above is allowed.
export {}
