/**
 * The role matrix as a table a person reads: every role with its properties, then every core
 * subject against every role, each cell the actions it holds — with the records a conditional rule
 * reaches and the fields a field rule reads. Pure: it renders whatever matrix it is handed, the
 * app's own (`kit.roles`) included.
 *
 * The app commits its table (`docs/roles-table.md`, written by `pnpm web roles:table`) and a
 * config test fails when the committed table no longer matches the matrix, so a change to who may
 * do what shows up in review as a diff of this table.
 */
import { CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import {
  type CellRule,
  cellRules,
  externalRoles,
  type RoleCell,
  type RoleMatrix,
  roleContractsOf,
  roleProperties,
} from './roles'

/** The file the app commits, from the repository root. */
export const ROLES_TABLE_FILE = 'docs/roles-table.md'

/** A table cell's text, with the characters a Markdown table cell cannot hold escaped. */
const cellText = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

/** A condition's value: the asking person, none, one value or a list. */
function valueText(value: unknown): string {
  if (value === null) return 'none'
  if (Array.isArray(value)) return `one of ${value.map(valueText).join(', ')}`
  if (value && typeof value === 'object') {
    if ('$actor' in value) return 'you'
    if ('$in' in value) return valueText((value as { $in: unknown }).$in)
    if ('$ne' in value) return `not ${valueText((value as { $ne: unknown }).$ne)}`
    return JSON.stringify(value)
  }
  return String(value)
}

/** One rule: its actions, then the records it reaches and the fields it reads. */
function ruleText(rule: CellRule): string {
  let text = rule.actions.join(', ')
  const when = rule.when as Record<string, unknown> | undefined
  if (when && Object.keys(when).length > 0) {
    const parts = Object.entries(when).map(([field, value]) => `${field} = ${valueText(value)}`)
    text += ` when ${parts.join(' and ')}`
  }
  if (rule.fields) text += ` (fields: ${rule.fields.join(', ')})`
  return text
}

/** Render `matrix` as the committed Markdown table. */
export function rolesTable(matrix: RoleMatrix<string>): string {
  const contracts = roleContractsOf(matrix)
  const held = new Set(Object.keys(matrix.roles))
  // Highest rank first, as the app lists them; a role the contracts do not name, after.
  const roles = [
    ...contracts.keys.filter(k => held.has(k)),
    ...[...held].filter(k => !contracts.keys.includes(k)),
  ]
  const yes = (on: boolean) => (on ? 'yes' : '—')
  // Only in an app that has external roles, so everyone else's committed table stays as it is.
  const external = externalRoles(matrix)
  const head = [
    'Role',
    'Label',
    'Rank',
    'Sees every row',
    'Platform',
    'Counts as a member',
    'Unit grants as',
    ...(external.length > 0 ? ['External'] : []),
  ]
  const lines = [
    '# Roles',
    '',
    'Generated from the app’s role matrix (`src/kit.ts`) by `pnpm web roles:table`; do not edit it',
    'by hand. A config test fails when it no longer matches the matrix.',
    '',
    '## Properties',
    '',
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
  ]
  for (const role of roles) {
    const contract = contracts.definitions[role]
    const props = roleProperties(matrix, role)
    const definition = matrix.roles[role]
    const grantsAs =
      definition?.unitGrantsAs === undefined ? 'itself' : (definition.unitGrantsAs ?? 'none')
    lines.push(
      `| ${[
        `\`${role}\``,
        contract?.label ?? '—',
        contract ? String(contract.rank) : '—',
        yes(props.seesAllRows),
        yes(props.platform),
        yes(props.countsAsMember),
        grantsAs,
        ...(external.length > 0 ? [yes(external.includes(role))] : []),
      ]
        .map(cellText)
        .join(' | ')} |`
    )
  }
  lines.push(
    '',
    '## Cells',
    '',
    'What each role holds on each core subject; `manage` is every action. A condition limits a',
    'rule to the records it names (`you` is the person asking).',
    '',
    `| Subject | ${roles.map(r => `\`${r}\``).join(' | ')} |`,
    `| --- | ${roles.map(() => '---').join(' | ')} |`
  )
  for (const subject of CORE_SUBJECTS) {
    const cells = roles.map(role => {
      const cells = matrix.roles[role]?.cells as Readonly<Record<string, RoleCell>> | undefined
      const rules = cellRules(cells?.[subject])
      return rules.length === 0 ? '—' : cellText(rules.map(ruleText).join('; '))
    })
    lines.push(`| ${subject} | ${cells.join(' | ')} |`)
  }
  return `${lines.join('\n')}\n`
}
