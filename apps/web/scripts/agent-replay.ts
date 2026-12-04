/**
 * `pnpm web agent:replay <agentKey> --tenant <id|slug>` — replay an agent's settled runs with the
 * code in this working tree (`src/api/services/agents/replay.ts`), and say what would change.
 *
 *   --tenant <id|slug>   required; without it, the tenants that have runs of this agent are listed
 *   --since <7d|24h|ISO> only runs created since then          --limit <n>  newest n (default 20)
 *   --run <id>           one run                               --json       the full results
 *   --live               ask a real model for what the record cannot answer (costs tokens).
 *                        Reads the tenant's knowledge base and prompts as they are TODAY, through
 *                        the Worker's own resolver: the tenant's configs first, then the Workers AI
 *                        binding — borrowed from Cloudflare through wrangler (`wrangler login`) —
 *                        and it warns before starting when knowledge search would be degraded
 *   --candidate <file>   replay a module's default-exported agent instead of the registry's
 *                        (same `meta.key`) — how `rf-agent-tune` proves a compiled variant
 *   --db-url <url>       another database (default: DATABASE_URL from .dev.vars)
 *   --record <dir>       ALSO write each run as a recording (`<dir>/<agent>-<runId>.json`) — what
 *                        the gate replays to catch a key change without a `meta.version` bump
 *                        (`tests/agent-recordings/`). A recording holds the run's input, output
 *                        and answers: record from development or a seeded tenant, and read it
 *                        before you commit it
 *
 * Read-only by construction: every run replays inside a READ ONLY transaction. Exit 0 when every
 * run matches, 1 when any differs or could not be replayed, 2 on a usage error.
 */

import { getScriptDatabase } from '@rocketflare/kit-core/db/client'
import { runAgentReplay } from '@rocketflare/kit-tools/dev/agent-replay'
import { agentDirectory } from '../src/api/services/agents/registry'
import { registeredSchema } from '../src/db/registered-schema'
import { kit } from '../src/kit'

// The app's entry: its agents, units, contracts, config, database (over its whole schema, plugins' tables included)
// and platform, handed to the replay, which imports none of them.
runAgentReplay(
  {
    agents: agentDirectory,
    units: kit.units,
    contracts: kit.contracts,
    openDatabase: url => getScriptDatabase(url, process.env, registeredSchema),
    config: env => kit.config(env),
    platform: (env, config) => kit.platform(env, config),
  },
  process.argv.slice(2)
).catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(2)
})
