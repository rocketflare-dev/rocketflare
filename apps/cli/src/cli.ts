#!/usr/bin/env node
import { type CliNames, envNames } from '@rocketflare/kit-cli/cli-names'
import { runActivityList } from '@rocketflare/kit-cli/commands/activity'
import {
  runAgentRunsList,
  runAgentsInspect,
  runAgentsInventory,
  runAgentsList,
  runAgentsRun,
} from '@rocketflare/kit-cli/commands/agents'
import { runAuditExport, runAuditList } from '@rocketflare/kit-cli/commands/agents-audit'
import { runConfigGet, runConfigPath, runConfigSet } from '@rocketflare/kit-cli/commands/config'
import {
  runDocsIngest,
  runDocsList,
  runDocsRetry,
  runDocsSearch,
} from '@rocketflare/kit-cli/commands/docs'
import { runEvalsPromote } from '@rocketflare/kit-cli/commands/evals'
import { runFactsReview, runFactsSettle } from '@rocketflare/kit-cli/commands/facts'
import { runFeaturesList } from '@rocketflare/kit-cli/commands/features'
import { runFeedbackList } from '@rocketflare/kit-cli/commands/feedback'
import {
  runGroupGrants,
  runGroupMembers,
  runGroupsList,
} from '@rocketflare/kit-cli/commands/groups'
import {
  runIntegrationsProducts,
  runIntegrationsShare,
  runIntegrationsTools,
} from '@rocketflare/kit-cli/commands/integration-choices'
import {
  runIntegrationsConnect,
  runIntegrationsEndpoints,
  runIntegrationsList,
  runIntegrationsSettings,
  runIntegrationsStatus,
  runIntegrationsTest,
} from '@rocketflare/kit-cli/commands/integrations'
import { runKeysList } from '@rocketflare/kit-cli/commands/keys'
import { runLogin } from '@rocketflare/kit-cli/commands/login'
import { runLogout } from '@rocketflare/kit-cli/commands/logout'
import { runMembersList } from '@rocketflare/kit-cli/commands/members'
import { runStatus } from '@rocketflare/kit-cli/commands/status'
import { runTracesList, runTracesShow } from '@rocketflare/kit-cli/commands/traces'
import { runWhoami } from '@rocketflare/kit-cli/commands/whoami'
import { CONFIG_KEYS, DEFAULT_SERVER_URL } from '@rocketflare/kit-cli/config'
import { type CommandContext, createContext } from '@rocketflare/kit-cli/context'
import { exitCodeFor } from '@rocketflare/kit-cli/errors'
import type { AnyCliPlugin } from '@rocketflare/kit-cli/plugins/types'
import { reportError } from '@rocketflare/kit-cli/report'
/**
 * CLI entry point. Wires commander to the thin command modules; the ONE place that maps
 * errors to exit codes (0 ok · 1 error · 2 not logged in · 3 forbidden) and prints them. Global
 * `--server <url>` and `--json` apply to every command. The app's file, not the kit's: it hands
 * the app's names (its command, env prefix, config directory and API-key prefix) and its
 * contracts to every command's context.
 */
import { AUDIT_EVENT_TYPES, type AuditEventType } from '@rocketflare/kit-contracts/ai/audit'
import { contracts } from '@rocketflare/shared/contracts'
import { Command, InvalidArgumentError } from 'commander'
import pkg from '../package.json'
import { APP_COMMANDS } from './app'
import { cliPlugins } from './plugins'

// `pnpm cli …` runs this from apps/cli; a path the person typed (`--batch ./runs.jsonl`, a plugin's
// bundle directory) means their own directory, which pnpm passes as INIT_CWD.
if (process.env.npm_lifecycle_event === 'cli' && process.env.INIT_CWD) {
  try {
    process.chdir(process.env.INIT_CWD)
  } catch {
    // A directory that has gone away: stay where pnpm put us.
  }
}

/**
 * The names this CLI runs under. `bin` is `package.json`'s `bin` key; `apiKeyPrefix` is the
 * server's (`apiKeyPrefix(APP_SLUG)`); the env prefix and the config directory are where a login
 * already lives, so changing either strands it. `version` is this package's, read here because the
 * entry is the app's file: nothing below it reads a `package.json`.
 */
const NAMES: CliNames = {
  bin: 'rocketflare',
  envPrefix: 'ROCKETFLARE',
  configDir: '.rocketflare',
  apiKeyPrefix: 'rocketflare_',
  version: pkg.version,
}
const ENV = envNames(NAMES)

interface GlobalOptions {
  server?: string
  json?: boolean
}

const program = new Command()
program
  .name(NAMES.bin)
  .description(`Command-line interface for the ${NAMES.bin} server`)
  .version(NAMES.version)
  .option(
    '--server <url>',
    `server URL (default: $${ENV.url} or config, else ${DEFAULT_SERVER_URL})`
  )
  .option('--json', 'print raw JSON instead of tables', false)
  .showHelpAfterError()
  .addHelpText(
    'after',
    `
Exit codes: 0 ok · 1 error · 2 not logged in · 3 forbidden
Env:        ${ENV.apiKey} · ${ENV.url} · ${ENV.configDir} · ${ENV.debug}`
  )

/** Run a command with a context built from the global options; print + exit-code any error. */
function action(handler: (ctx: CommandContext, command: Command) => Promise<void>) {
  return async (...args: unknown[]) => {
    const command = args.at(-1) as Command
    const globals = command.optsWithGlobals<GlobalOptions>()
    try {
      // The app's contracts: every command (a plugin's and a domain's too) parses with its closed sets.
      const ctx = await createContext({
        names: NAMES,
        server: globals.server,
        json: globals.json,
        contracts,
      })
      await handler(ctx, command)
    } catch (error) {
      reportError(error, { json: globals.json ?? false, debug: Boolean(process.env[ENV.debug]) })
      process.exitCode = exitCodeFor(error)
    }
  }
}

function positiveInt(label: string) {
  return (value: string) => {
    const n = Number(value)
    if (!Number.isInteger(n) || n < 1)
      throw new InvalidArgumentError(`${label} must be a positive integer`)
    return n
  }
}

// ---- auth ----------------------------------------------------------------------------------

program
  .command('login')
  .description('sign in through the browser and store an API key')
  .option('--server <url>', 'server URL to sign in to')
  .action(action(ctx => runLogin(ctx)))

program.command('logout').description('remove the stored API key').action(action(runLogout))

program
  .command('whoami')
  .description('show the signed-in user and tenant')
  .action(action(runWhoami))

program
  .command('status')
  .description('check the configured server health and login state')
  .action(action(runStatus))

// ---- tenant-scoped -------------------------------------------------------------------------

// The kit's read-list commands, registered as an example (`members`, `keys`, `activity`: surface
// `example-cli-commands`). Leaving one out of this file is how an app drops it.
const members = program.command('members').description('members of the active tenant')
members
  .command('list')
  .description('list members')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runMembersList(ctx, cmd.opts())))

const groups = program.command('groups').description('groups of the active tenant (admin+)')
groups
  .command('list')
  .description('list groups with their member counts')
  .action(action(runGroupsList))
groups
  .command('members <groupId>')
  .description('list the people in one group')
  .action(action((ctx, cmd) => runGroupMembers(ctx, String(cmd.args[0] ?? ''))))
groups
  .command('grants')
  .description('list which groups hold which role in which domain')
  .action(action(runGroupGrants))

const features = program
  .command('features')
  .description('feature flags in effect for the active tenant')
features
  .command('list', { isDefault: true })
  .description('list features and whether they are on')
  .action(action(runFeaturesList))

const integrations = program
  .command('integrations')
  .description('the connections to outside services (a CRM, a calendar, …) the key can see')
integrations
  .command('list')
  .description('list connections with their status')
  .option('--integration <id>', 'only this integration')
  .option('--owner <who>', "org (the organisation's), mine (yours) or all", 'all')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runIntegrationsList(ctx, cmd.opts())))
integrations
  .command('status [integration]')
  .description('each integration, whether it is on, and its connections by status')
  .action(
    action((ctx, cmd) => runIntegrationsStatus(ctx, cmd.args[0] ? String(cmd.args[0]) : undefined))
  )
integrations
  .command('connect <integrationId>')
  .description(
    'connect an API-key integration; the key comes from standard input or --key-file, never an argument'
  )
  .option('--owner <who>', "org (the organisation's) or user (yours)", 'org')
  .option('--key-file <path>', 'read the key from this file instead of standard input')
  .option('--enable', 'turn the integration on for the organisation when it is off')
  .action(
    action((ctx, cmd) =>
      runIntegrationsConnect(ctx, String(cmd.args[0] ?? ''), {
        owner: cmd.opts().owner,
        keyFile: cmd.opts().keyFile,
        enable: cmd.opts().enable,
      })
    )
  )
integrations
  .command('settings <integrationId> [changes...]')
  .description("show an integration's settings, or change them: name=value, one or more")
  .action(
    action((ctx, cmd) =>
      runIntegrationsSettings(ctx, String(cmd.args[0] ?? ''), cmd.args.slice(1).map(String))
    )
  )
integrations
  .command('endpoints [integration]')
  .description(
    'the address each integration sends updates to (to give the vendor, or to tunnel locally)'
  )
  .action(
    action((ctx, cmd) =>
      runIntegrationsEndpoints(ctx, cmd.args[0] ? String(cmd.args[0]) : undefined)
    )
  )
integrations
  .command('test <connectionId>')
  .description('check one connection now; exits 1 when it is not working')
  .action(action((ctx, cmd) => runIntegrationsTest(ctx, String(cmd.args[0] ?? ''))))
integrations
  .command('tools <id>')
  .description("each tool of an integration and its choice; --mine for your own account's")
  .option('--allow <tool...>', 'always allow these')
  .option('--ask <tool...>', 'these need approval each time')
  .option('--off <tool...>', 'turn these off')
  .option('--default <tool...>', "with --mine: back to the organisation's choice")
  .option('--mine', 'choose for the account you connected, not for the organisation')
  .action(action((ctx, cmd) => runIntegrationsTools(ctx, String(cmd.args[0] ?? ''), cmd.opts())))
integrations
  .command('products <id>')
  .description('the products of an integration that has several, each on or off')
  .option('--on <product...>', 'turn these on')
  .option('--off <product...>', 'turn these off')
  .action(action((ctx, cmd) => runIntegrationsProducts(ctx, String(cmd.args[0] ?? ''), cmd.opts())))
integrations
  .command('share <id> <on|off>')
  .description("whether agents use the organisation's account for people without their own")
  .action(
    action((ctx, cmd) =>
      runIntegrationsShare(ctx, String(cmd.args[0] ?? ''), String(cmd.args[1] ?? ''))
    )
  )

const keys = program.command('keys').description('API keys of the active tenant')
keys.command('list').description('list API keys (prefixes only)').action(action(runKeysList))

const activity = program
  .command('activity')
  .description('activity log of the active tenant (admin+)')
activity
  .command('list')
  .description('list recent activity events')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .option('--type <name>', 'filter by dotted event type, e.g. member.invited')
  .action(action((ctx, cmd) => runActivityList(ctx, cmd.opts())))

const agents = program
  .command('agents')
  .description('agents of the active tenant — start runs, one at a time or in batches')
agents
  .command('list')
  .description('list the agents: their unit, maxAutonomy, and which can run in a batch')
  .action(action(runAgentsList))
agents
  .command('run <key>')
  .description('start a run from a JSON file, or one run per line of a JSONL file')
  .option('--input <file>', 'a JSON file holding one input')
  .option('--batch <file>', 'a JSONL file, one input per line (non-exclusive agents only)')
  .option('--subject <type:id>', 'the record the run is about, e.g. example-sales:leads:<id>')
  .action(action((ctx, cmd) => runAgentsRun(ctx, cmd.args[0] ?? '', cmd.opts())))
const agentRuns = agents.command('runs').description('agent runs')
agentRuns
  .command('list')
  .description('list runs, newest first — your own, or every run for an admin')
  .option('--agent <key>', 'only this agent')
  .option('--status <status>', 'queued | running | awaiting_input | succeeded | failed | cancelled')
  .option('--batch <id>', 'only the runs one batch created')
  .option('--parent <runId>', "one run's child runs (children are otherwise left out)")
  .option('--domain <id>', "only runs of one unit's agents (core, a plugin's or a domain's id)")
  .option('--since <date>', 'only runs created at or after this ISO date or time')
  .option(
    '--agent-version <n>',
    'only runs recorded under this meta.version',
    positiveInt('--agent-version')
  )
  .option('--subject <type[:id]>', 'only runs about one record, or about records of one type')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runAgentRunsList(ctx, cmd.opts())))
agents
  .command('inventory')
  .description(
    "every unit's agents and tools: computed autonomy tier, maxAutonomy, egress, trifecta (admin+)"
  )
  .action(action(runAgentsInventory))
agents
  .command('inspect <runId>')
  .description("a run's timeline: events, turns, effects, decisions, asks, children, spend")
  .action(action((ctx, cmd) => runAgentsInspect(ctx, cmd.args[0] ?? '')))

const auditType = (value: string): AuditEventType => {
  if (!(AUDIT_EVENT_TYPES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`--type must be one of ${AUDIT_EVENT_TYPES.join(', ')}`)
  }
  return value as AuditEventType
}
const agentsAudit = agents
  .command('audit')
  .description(
    'the agent audit record: runs, decisions, tool calls, approvals, admin changes (admin+)'
  )
agentsAudit
  .command('export')
  .description('every matching event, oldest first, as NDJSON (stdout, or --out)')
  .option('--from <date>', 'only events at or after this ISO date or time')
  .option('--to <date>', 'only events at or before this ISO date or time')
  .option('--type <type>', 'only one event type, e.g. tool.called', auditType)
  .option('--run <runId>', "only one run's events")
  .option('--out <file>', 'write the NDJSON to this file (mode 0600) instead of stdout')
  .action(action((ctx, cmd) => runAuditExport(ctx, cmd.opts())))
agentsAudit
  .command('list')
  .description('the newest events, newest first')
  .option('--from <date>', 'only events at or after this ISO date or time')
  .option('--to <date>', 'only events at or before this ISO date or time')
  .option('--type <type>', 'only one event type, e.g. tool.called', auditType)
  .option('--run <runId>', "only one run's events")
  .option('--limit <n>', 'how many (default 50, max 10000)', positiveInt('--limit'))
  .action(action((ctx, cmd) => runAuditList(ctx, cmd.opts())))

const traces = program
  .command('traces')
  .description('AI traces of the active tenant — agent runs, chat turns, AI jobs (admin+)')
traces
  .command('list')
  .description('list recent traces, newest first')
  .option('--agent <key>', 'only this agent or surface, e.g. chat, example-agents.research-topic')
  .option('--status <status>', 'ok | error', (value: string) => {
    if (value !== 'ok' && value !== 'error')
      throw new InvalidArgumentError('--status must be ok or error')
    return value
  })
  .option('--run <id>', 'only the trace of this agent run')
  .option('--conversation <id>', 'only traces of this chat thread')
  .option('--since <iso>', 'only traces that started at or after this ISO timestamp')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(
    action((ctx, cmd) => {
      const { run, ...rest } = cmd.opts()
      return runTracesList(ctx, { ...rest, runId: run })
    })
  )
traces
  .command('show <id>')
  .description('print one trace as a span tree — <id> is a trace id, agent run id or message id')
  .option('--full', 'print tool/model content unclipped')
  .action(action((ctx, cmd) => runTracesShow(ctx, cmd.args[0] ?? '', cmd.opts())))

const docs = program.command('docs').description('the knowledge base: documents and search')
docs
  .command('list')
  .description('list the documents you can see, newest first')
  .option('--status <status>', 'pending | indexed | failed')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runDocsList(ctx, cmd.opts())))
docs
  .command('search <query>')
  .description('search the knowledge base (the same hybrid search chat uses)')
  .option('--limit <n>', 'passages to return (max 20)', positiveInt('--limit'))
  .option('--document <id>', 'search one document only')
  .action(action((ctx, cmd) => runDocsSearch(ctx, cmd.args[0] ?? '', cmd.opts())))
docs
  .command('ingest <file>')
  .description('add a text file (.txt, .md, .csv…) to the knowledge base, shared with everyone')
  .option('--title <title>', 'document title (default: the file name)')
  .option('--source <source>', 'where it came from (default: upload)')
  .option('--written <date>', 'when it was written, YYYY-MM-DD (default: today)')
  .action(action((ctx, cmd) => runDocsIngest(ctx, cmd.args[0] ?? '', cmd.opts())))
docs
  .command('retry <id>')
  .description('index a failed document again (yours, or any as admin+)')
  .action(action((ctx, cmd) => runDocsRetry(ctx, cmd.args[0] ?? '')))

const facts = program
  .command('facts')
  .description('knowledge facts read from documents: what is waiting for a person')
facts
  .command('review')
  .description('list open items — facts that are unsure or disagree, and names that may be one')
  .option('--mine', 'only items addressed to me (an admin sees everyone’s otherwise)')
  .option('--kind <kind>', 'fact | possibleMatch')
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runFactsReview(ctx, cmd.opts())))
for (const [verb, help] of [
  ['confirm', 'the fact is right'],
  ['reject', 'the fact is wrong'],
  ['prefer', 'this side of a disagreement is right; the others are rejected'],
] as const) {
  facts
    .command(`${verb} <factId>`)
    .description(help)
    .action(action((ctx, cmd) => runFactsSettle(ctx, verb, cmd.args[0] ?? '')))
}
facts
  .command('replace <factId>')
  .description('it changed: this side is true now, the others were until then')
  .option('--since <date>', 'the first day it was true, YYYY-MM-DD (default: what its source says)')
  .action(action((ctx, cmd) => runFactsSettle(ctx, 'replace', cmd.args[0] ?? '', cmd.opts())))
facts
  .command('change <factId> <value>')
  .description('the documents are wrong or out of date: set the value yourself')
  .option('--since <date>', 'the old value was right until this day, YYYY-MM-DD (default: never)')
  .action(
    action((ctx, cmd) =>
      runFactsSettle(ctx, 'change', cmd.args[0] ?? '', { ...cmd.opts(), value: cmd.args[1] })
    )
  )
facts
  .command('undo <factId>')
  .description('take back the last thing decided about a fact')
  .action(action((ctx, cmd) => runFactsSettle(ctx, 'undo', cmd.args[0] ?? '')))

const feedback = program
  .command('feedback')
  .description('thumbs up/down on AI answers — the eval promotion queue (admin+)')
feedback
  .command('list')
  .description('list feedback, newest first')
  .option('--rating <rating>', 'up | down', (value: string) => {
    if (value !== 'up' && value !== 'down')
      throw new InvalidArgumentError('--rating must be up or down')
    return value
  })
  .option('--target <target>', 'message | agent_run', (value: string) => {
    if (value !== 'message' && value !== 'agent_run')
      throw new InvalidArgumentError('--target must be message or agent_run')
    return value
  })
  .option('--page <n>', 'page number', positiveInt('--page'))
  .option('--page-size <n>', 'items per page (max 200)', positiveInt('--page-size'))
  .action(action((ctx, cmd) => runFeedbackList(ctx, cmd.opts())))

const evals = program.command('evals').description('eval datasets (pnpm eval runs them)')
evals
  .command('promote <id>')
  .description(
    'append a real answer (message or agent run id) to apps/evals/datasets/<name>.jsonl as a draft case (admin+)'
  )
  .requiredOption('--dataset <name>', 'dataset file name, without .jsonl')
  .option('--dir <path>', 'datasets directory (default: apps/evals/datasets, found from the cwd)')
  .option('--run', 'the id is an agent run (skip the message lookup)')
  .option('--id <caseId>', 'case id to write (default message-<8> / run-<8>)')
  .option('--yes', 'write without asking — the case contains tenant data')
  .action(action((ctx, cmd) => runEvalsPromote(ctx, cmd.args[0] ?? '', cmd.opts())))

// ---- config --------------------------------------------------------------------------------

const config = program.command('config').description('read or edit the CLI config file')
config
  .command('get [key]')
  .description(`print the config (API key redacted); keys: ${CONFIG_KEYS.join(', ')}`)
  .action(action((ctx, cmd) => runConfigGet(ctx, cmd.args[0])))
config
  .command('set <key> <value>')
  .description('set a config value')
  .action(action((ctx, cmd) => runConfigSet(ctx, cmd.args[0] ?? '', cmd.args[1] ?? '')))
config.command('path').description('print the config file path').action(action(runConfigPath))

// ---- plugins -------------------------------------------------------------------------------

// Installed plugins register LAST, so `--help` lists the built-in commands first and a plugin's
// under its own id. They get the same `action()` wrapper, and so the same context, error printer
// and exit-code mapping as everything above.
for (const plugin of cliPlugins) plugin.register(program, action)
// Then the app's own domains (`app.ts`), through the same wrapper.
const appCommands: readonly AnyCliPlugin[] = APP_COMMANDS
for (const domain of appCommands) domain.register(program, action)

program.parseAsync(process.argv)
