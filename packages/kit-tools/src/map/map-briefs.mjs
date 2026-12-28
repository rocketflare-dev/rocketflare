/**
 * The brief `pnpm map next` prints for each ticket, one template per kind. A brief is all its
 * subagent knows: the goal and the destination, the rules with their numbers and words, the
 * contract, what to read by path (never restated here), how to work, the report's shape and its
 * last step, `pnpm map done T<n>`.
 * Tests: `packages/kit-tools/tests/config/map-lib.test.ts`.
 */

/** A ticket does not say whether it is one of these, so its brief says when to read more. */
const WHEN = [
  'only to connect an outside service: `.claude/skills/rf-integrate/SKILL.md`',
  'only for code in `packages/plugin-*`: `.claude/skills/rf-plugin/SKILL.md`',
  'only for facts read from documents: `.claude/rules/kit/knowledge-facts.md`',
]

/**
 * Each kind: the phase whose work it is, the model that runs it (`null`: the main session's own
 * work, never a subagent's), and what its brief says to read and do.
 */
export const KINDS = Object.freeze({
  setup: {
    phase: 'setup',
    model: 'sonnet',
    read: ['`.claude/skills/rf-adapt/SKILL.md`, and follow it: the rename'],
    work: 'Run it alone: everything else waits on it.',
  },
  question: {
    phase: 'chart',
    model: 'haiku',
    read: [
      '`docs/kit-sdk/llms.txt` for a name and its lines',
      'the rules in `.claude/rules/kit/` that the question touches',
      '`.claude/rules/kit/domains.md`, "One example file per need", then only the example file it names',
    ],
    work: 'Answer in a few lines, each with `file:line`. Write and change nothing.',
  },
  contract: {
    phase: 'contracts',
    model: null,
    read: ['`.claude/rules/kit/domains.md`', '`.claude/rules/kit/database.md`', ...WHEN],
    work: 'Yours, not a subagent’s: the zod schemas in `packages/shared/src/<feature>/`, the tables and the migration (`pnpm db:generate`).',
  },
  server: {
    phase: 'build',
    model: 'sonnet',
    read: [
      '`.claude/rules/kit/api.md`',
      '`.claude/rules/kit/testing-api.md`',
      '`.claude/rules/kit/domains.md`, "One example file per need", then only the example file it names',
      '`docs/kit-sdk/llms.txt` for a name’s signature',
      ...WHEN,
    ],
  },
  ui: {
    phase: 'build',
    model: 'sonnet',
    read: [
      '`.claude/rules/kit/ui.md`',
      '`.claude/rules/kit/nav.md`',
      '`.claude/rules/kit/domains.md`, "One example file per need", then only the example file it names',
      '`docs/kit-sdk/llms.txt` for a name’s signature',
    ],
  },
  agent: {
    phase: 'build',
    model: 'sonnet',
    read: [
      '`.claude/rules/kit/agents.md`',
      '`.claude/rules/kit/tools.md`',
      '`.claude/rules/kit/domains.md`, "One example file per need", then only the example file it names',
      '`docs/kit-sdk/llms.txt` for a name’s signature',
      ...WHEN,
    ],
  },
  import: {
    phase: 'build',
    model: 'sonnet',
    read: [
      '`.claude/rules/kit/api.md` (routes enqueue: the import runs as a job)',
      '`.claude/rules/kit/testing-api.md`',
      '`.claude/rules/kit/domains.md`, "One example file per need", then only the example file it names',
      '`docs/kit-sdk/llms.txt` for a name’s signature',
      ...WHEN,
    ],
  },
  brand: {
    phase: 'build',
    model: 'sonnet',
    read: ['`.claude/skills/rf-adapt/SKILL.md`, its brand steps only: colours, logo, wording'],
    work: 'Nothing waits on it: it runs beside the other tickets.',
  },
  fix: {
    phase: 'build',
    model: 'sonnet',
    read: [
      'the rule in `.claude/rules/kit/` for each path you touch',
      '`.claude/rules/kit/testing.md`',
      ...WHEN,
    ],
    work: 'First a test that fails and shows the problem, then the fix.',
  },
})

export const TICKET_KINDS = Object.freeze(Object.keys(KINDS))

const HOW_TO_WORK = [
  'Write files with Write and Edit, so the guard and the rules for the paths you touch reach you.',
  'Check your work with your own tests (`pnpm test api <file>`), `pnpm gate lint typecheck` and, for a domain, the unit check (`pnpm test config packages/kit-testkit/checks/config/units.test.ts`). Never the full gate.',
  'Never edit the app’s lists (`src/app.ts` and its twins), the contract or the migration: a change you need goes in your report.',
]

/** The rules a ticket covers, as `R<n>. <words>` lines. */
function ruleLines(state, ticket) {
  const byId = new Map((state.rules ?? []).map(r => [r.id, r.text]))
  return (ticket.rules ?? []).map(id => `${id}. ${byId.get(id) ?? '(missing)'}`)
}

/**
 * The full brief of one ticket.
 * @param {any} state the build
 * @param {any} ticket one of its tickets
 */
export function briefFor(state, ticket) {
  const kind = KINDS[ticket.kind]
  const out = []
  const who = kind.model ? `model: ${kind.model}` : 'yours'
  out.push(`### ${ticket.id} · ${ticket.kind} · ${who}`, '')
  out.push(`Goal: ${ticket.goal}`)
  out.push(`Destination: ${state.destination}`)
  out.push('Out of scope: anything outside this goal.')
  const rules = ruleLines(state, ticket)
  if (rules.length) {
    out.push(
      '',
      'Rules, in the person’s words. Each gets a test whose name starts with its number:'
    )
    out.push(...rules)
  }
  if (ticket.feature && kind.phase === 'build') {
    out.push(
      '',
      `Contract: \`packages/shared/src/${ticket.feature}/\` and its tables. Build against it; never change it.`
    )
  }
  out.push('', 'Read, and only this:', ...kind.read.map(line => `- ${line}`))
  out.push('', 'How to work:')
  if (kind.work) out.push(`- ${kind.work}`)
  if (ticket.kind !== 'question' && ticket.kind !== 'setup' && kind.model)
    out.push(...HOW_TO_WORK.map(line => `- ${line}`))
  if (!kind.model) {
    out.push(
      '',
      ticket.feature
        ? 'When every contract is written: `pnpm map done contract` (it runs `pnpm gate typecheck`).'
        : `When it is written: \`pnpm map done ${ticket.id}\` (it runs \`pnpm gate typecheck\`).`
    )
    return out.join('\n')
  }
  out.push('', reportShape(ticket))
  out.push(
    '',
    `Last step: pipe the report to \`pnpm map done ${ticket.id} <<'EOF'\` … \`EOF\`. If it refuses, fix what it names and run it again.`
  )
  return out.join('\n')
}

function reportShape(ticket) {
  if (ticket.kind === 'question')
    return 'Report: the answer, under 150 words, each claim with `file:line`.'
  const lines = [
    'Report, under 200 words: the files written, the tests run and their result, the decisions you took, anything you could not do.',
  ]
  if ((ticket.rules ?? []).length) {
    lines.push(
      'End it with a `## Rules` section, one line per rule:',
      '',
      '    ## Rules',
      `    ${ticket.rules[0]}: <test file>:<test name>`,
      `    ${ticket.rules[0]}: not built: <reason>`
    )
  }
  return lines.join('\n')
}
