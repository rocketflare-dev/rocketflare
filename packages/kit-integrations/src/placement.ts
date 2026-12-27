/**
 * Where a connection's credential may go, for an integration whose vendor is not one fixed place:
 *
 * - **Named environments** (`environments`): a sandbox and a production on different hosts, the
 *   sign-in and the token endpoint among them. A config key picks the one NEW connections are made in.
 * - **A key that follows a setting** (`apiKeyAuth({ follows })`): one key, for whichever provider the
 *   admin picked, each with its own hosts and its own header.
 *
 * What was picked is written on the connection when it is made (`environment`, `key_setting`), and
 * `placedDefinition` answers the integration as THAT connection sees it: an ordinary declaration,
 * with that place's hosts, endpoints and key placement and no other's. Everything that sends a
 * credential reads its hosts from there, so a config or a setting changed later never moves a
 * credential to another host. A connection that says nothing, or names a place the code no longer
 * declares, has no definition: it calls nowhere until it is made again.
 *
 * Pure: no database, no network. The check at the moment of a call is `client/still-placed.ts`.
 */
import {
  type IntegrationSettingField,
  type IntegrationSettingsForm,
  publicHttpsUrlProblem,
} from '@rocketflare/kit-contracts/integrations'
import type { ApiKeyAuth, IntegrationDefinition } from './define'

/** What a connection was made for: both null for an integration with one place. */
export interface Placement {
  readonly environment: string | null
  readonly keySetting: string | null
}

type Config = Readonly<Record<string, unknown>>

const own = <T>(record: Readonly<Record<string, T>>, key: string | null | undefined) =>
  key != null && Object.hasOwn(record, key) ? record[key] : undefined

const followingKey = (def: IntegrationDefinition) =>
  def.auth.find((a): a is ApiKeyAuth => a.kind === 'api_key' && a.follows !== undefined)

/** Whether where a credential goes depends on the connection. */
export function variesByConnection(def: IntegrationDefinition): boolean {
  return def.environments !== undefined || followingKey(def) !== undefined
}

function inEnvironment(def: IntegrationDefinition, name: string | null) {
  const { environments, ...rest } = def
  if (!environments) return def
  const at = own(environments.options, name)
  if (!at) return null
  return {
    ...rest,
    hosts: [...def.hosts, ...at.hosts],
    auth: def.auth.map(a => (a.kind === 'oauth2' ? { ...a, ...at.oauth } : a)),
  } satisfies IntegrationDefinition
}

function forSetting(def: IntegrationDefinition, value: string | null) {
  const key = followingKey(def)
  if (!key?.follows) return def
  const target = own(key.follows.values, value)
  if (!target) return null
  const { follows: _, ...plain } = key
  return {
    ...def,
    hosts: [...def.hosts, ...target.hosts],
    auth: def.auth.map(a =>
      a === key ? { ...plain, ...(target.place && { place: target.place, name: target.name }) } : a
    ),
  } satisfies IntegrationDefinition
}

/** The integration as this connection sees it, or null when it may call nowhere. */
export function placedDefinition(
  def: IntegrationDefinition,
  placement: Placement
): IntegrationDefinition | null {
  const placed = inEnvironment(def, placement.environment)
  return placed && forSetting(placed, placement.keySetting)
}

/** The vendor's address in the connection's environment; null for an integration with none. */
export function environmentAddress(def: IntegrationDefinition, placement: Placement): URL | null {
  const at = def.environments && own(def.environments.options, placement.environment)
  return at ? new URL(at.baseUrl) : null
}

/** The environment new connections are made in; null when none is declared or the config names none. */
export function configuredEnvironment(def: IntegrationDefinition, cfg: Config): string | null {
  if (!def.environments) return null
  const name = cfg[def.environments.configKey]
  return typeof name === 'string' && own(def.environments.options, name) ? name : null
}

/** An installation's settings as its schema reads them, defaults filled in. */
export function effectiveSettings(
  def: IntegrationDefinition,
  stored: Readonly<Record<string, unknown>> | null | undefined
): Readonly<Record<string, unknown>> {
  const parsed = def.settings?.safeParse(stored ?? {})
  return parsed?.success ? (parsed.data as Record<string, unknown>) : (stored ?? {})
}

/** The value of the setting the integration's key follows, as the admin has it now; null for none. */
export function chosenKeySetting(
  def: IntegrationDefinition,
  stored: Readonly<Record<string, unknown>> | null | undefined
): string | null {
  const follows = followingKey(def)?.follows
  if (!follows) return null
  const value = effectiveSettings(def, stored)[follows.setting]
  return typeof value === 'string' && own(follows.values, value) ? value : null
}

/** The setting the integration's key follows; undefined for a key that follows none. */
export function keyFollows(def: IntegrationDefinition): string | undefined {
  return followingKey(def)?.follows?.setting
}

const fieldOf = (def: IntegrationDefinition, name: string | undefined) =>
  def.settingsForm?.find(f => f.name === name)

/** The label of the setting an admin must choose before a key can be given; null when nothing is owed. */
export function settingOwed(
  def: IntegrationDefinition,
  stored: Readonly<Record<string, unknown>> | null | undefined
): string | null {
  const setting = keyFollows(def)
  if (!setting || chosenKeySetting(def, stored)) return null
  return fieldOf(def, setting)?.label ?? setting
}

/** What a choice is called on screen. */
export function optionLabel(def: IntegrationDefinition, value: string | null): string | null {
  const field = fieldOf(def, keyFollows(def))
  return field?.kind === 'choice'
    ? (field.options.find(o => o.value === value)?.label ?? null)
    : null
}

/** The form an admin fills in, with what is saved; undefined for an integration that declares none. */
export function settingsFormOf(
  def: IntegrationDefinition,
  stored: Readonly<Record<string, unknown>> | null | undefined
): IntegrationSettingsForm | undefined {
  if (!def.settingsForm) return undefined
  const settings = effectiveSettings(def, stored)
  const values: Record<string, string> = {}
  for (const { name } of def.settingsForm) {
    const value = settings[name]
    if (typeof value === 'string') values[name] = value
  }
  const follows = keyFollows(def)
  return { fields: [...def.settingsForm], values, ...(follows && { keyFollows: follows }) }
}

/**
 * Every problem with `environments`, `settingsForm` and a key that follows a setting. Each place is
 * then checked as the ordinary declaration it stands for, by `problemsOf`.
 */
export function placementProblems(
  def: IntegrationDefinition,
  problemsOf: (def: IntegrationDefinition) => string[]
): string[] {
  const problems = settingsFormProblems(def)
  const key = followingKey(def)
  const { environments } = def
  if ((environments || key) && def.kind === 'mcp') {
    problems.push(
      'an MCP integration has one address: no environments, no key that follows a setting'
    )
  }
  if (key?.follows) {
    const { setting, values } = key.follows
    const field = fieldOf(def, setting)
    if (def.auth.length > 1) {
      problems.push(
        'a key that follows a setting is the only way to connect: declare no other auth'
      )
    }
    if (field?.kind !== 'choice') {
      problems.push(`the key follows "${setting}", which is not a choice on settingsForm`)
    } else {
      const options = field.options.map(o => o.value)
      for (const value of options.filter(o => !own(values, o))) {
        problems.push(`the key follows "${setting}", and its option "${value}" names no hosts`)
      }
      for (const value of Object.keys(values).filter(v => !options.includes(v))) {
        problems.push(`the key follows "${setting}", which has no option "${value}"`)
      }
    }
  }
  if (environments) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(environments.configKey)) {
      problems.push('environments needs configKey, the name of the config value that picks one')
    }
    if (def.baseUrl) problems.push('environments name their own addresses: declare no baseUrl')
    const seen = new Map<string, string>(def.hosts.map(h => [h, 'hosts']))
    for (const [name, at] of Object.entries(environments.options)) {
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) {
        problems.push(`environment "${name}" is not a name: lower case, "_" or "-" inside`)
      }
      // A host two environments share would take one's credential to the other.
      for (const host of new Set(at.hosts)) {
        const other = seen.get(host)
        if (other) problems.push(`environment "${name}" host "${host}" is also in ${other}`)
        else seen.set(host, `environment "${name}"`)
      }
      if (publicHttpsUrlProblem(at.baseUrl) || !at.hosts.includes(new URL(at.baseUrl).hostname)) {
        problems.push(`environment "${name}" baseUrl is not an https address on its hosts`)
      }
    }
    if (Object.keys(environments.options).length === 0) problems.push('environments names none')
  }
  // A place that is itself wrong would be reported again by each check of it.
  if (problems.length > 0 && variesByConnection(def)) return problems
  for (const environment of environments ? Object.keys(environments.options) : [null]) {
    for (const value of key?.follows ? Object.keys(key.follows.values) : [null]) {
      const place = placedDefinition(def, { environment, keySetting: value })
      const where = [environment, value].filter(Boolean).join(', ')
      for (const problem of place ? problemsOf(place) : []) {
        problems.push(where ? `in "${where}": ${problem}` : problem)
      }
    }
  }
  return problems
}

function settingsFormProblems(def: IntegrationDefinition): string[] {
  const form = def.settingsForm
  if (!form) return []
  const problems: string[] = []
  if (!def.settings)
    problems.push('settingsForm needs settings, the schema that checks what is saved')
  const names = form.map(f => f.name)
  if (new Set(names).size !== names.length) problems.push('settingsForm names a field twice')
  const shape = (def.settings as { shape?: Readonly<Record<string, SettingSchema>> } | undefined)
    ?.shape
  for (const field of form) {
    if (!field.label.trim()) problems.push(`setting "${field.name}" needs a label`)
    const schema = shape && own(shape, field.name)
    if (shape && !schema) problems.push(`setting "${field.name}" is not in the settings schema`)
    if (field.kind === 'choice') problems.push(...choiceProblems(field, schema))
  }
  return problems
}

type SettingSchema = { safeParse(value: unknown): { success: boolean } }

function choiceProblems(
  field: Extract<IntegrationSettingField, { kind: 'choice' }>,
  schema: SettingSchema | undefined
): string[] {
  const values = field.options.map(o => o.value)
  const problems: string[] = []
  if (values.length === 0) problems.push(`setting "${field.name}" has no options`)
  if (new Set(values).size !== values.length) {
    problems.push(`setting "${field.name}" has one option twice`)
  }
  for (const value of values) {
    if (schema && !schema.safeParse(value).success) {
      problems.push(`setting "${field.name}" option "${value}" is refused by the settings schema`)
    }
  }
  return problems
}
