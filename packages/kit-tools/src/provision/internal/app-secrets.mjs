/**
 * The Worker secrets the APP declares: its own and its domains', in `.rocketflare.json` `secrets`.
 *
 * A plugin declares its secrets in its `plugin.json` (`vars` with `secret: true`,
 * `./plugin-resources.ts`). An app and its domains have no plugin manifest, so theirs are one list
 * in the file every tool already reads, as JSON because the readers are plain Node (`provision
 * secrets`, `pnpm preflight`, `pnpm bootstrap`) and import no app TypeScript:
 *
 *   "secrets": [
 *     { "name": "PAYMENTS_API_KEY", "description": "the payment provider's key", "required": true,
 *       "unit": "billing" }
 *   ]
 *
 * `name` is the Worker secret's name (`env.PAYMENTS_API_KEY`); `description` says what it is for
 * and what breaks without it (it is printed beside the name, never the value); `required` (default
 * false) makes `provision secrets <env>` refuse to finish while the Worker lacks it and preflight
 * warn while `.dev.vars` does; `unit` names the domain that reads it, when one does (the app's
 * `config.test` checks it names a domain). The key is the app's: `kit:upgrade` never replaces it.
 *
 * A secret is never a `[vars]` key in a toml, never written by a tool to any file but the
 * git-ignored `.dev.vars` and `.provision.env` (as a blank line to fill in), and never printed.
 * Pure except `readAppSecrets`.
 */
import fs from 'node:fs'
import path from 'node:path'

/** The `.rocketflare.json` key. */
export const APP_SECRETS_KEY = 'secrets'

/** A Worker secret's name: upper-case letters, digits and `_`, starting with a letter. */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/

const UNIT_RE = /^[a-z][a-z0-9-]*$/

/**
 * `{ secrets, problems }` from the raw `secrets` value. `secrets` holds every valid entry,
 * `{ name, description, required, unit }` (`unit` null when absent); `problems` one sentence per
 * entry that is not, so a reader can refuse with all of them at once. Absent is `[]`.
 */
export function validateAppSecrets(raw) {
  const secrets = []
  const problems = []
  if (raw === undefined || raw === null) return { secrets, problems }
  if (!Array.isArray(raw)) {
    problems.push('`secrets` must be an array of { name, description, required?, unit? }')
    return { secrets, problems }
  }
  const seen = new Set()
  raw.forEach((entry, i) => {
    const at = `secrets[${i}]`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${at} must be an object { name, description, required?, unit? }`)
      return
    }
    const { name, description, required, unit } = entry
    const known = new Set(['name', 'description', 'required', 'unit'])
    const extra = Object.keys(entry).filter(k => !known.has(k) && !k.startsWith('$'))
    if (typeof name !== 'string' || !SECRET_NAME_RE.test(name)) {
      problems.push(`${at}: name must match ${SECRET_NAME_RE.source} (got ${JSON.stringify(name)})`)
      return
    }
    const bad = []
    if (typeof description !== 'string' || description.trim() === '')
      bad.push('description must be a non-empty string')
    if (required !== undefined && typeof required !== 'boolean')
      bad.push('required must be a boolean')
    if (unit !== undefined && (typeof unit !== 'string' || !UNIT_RE.test(unit)))
      bad.push('unit must be a unit id (lower-case letters, digits and -)')
    if (extra.length) bad.push(`unknown key(s) ${extra.join(', ')}`)
    if (seen.has(name)) bad.push('declared twice')
    if (bad.length) {
      problems.push(`${at} ${name}: ${bad.join('; ')}`)
      return
    }
    seen.add(name)
    secrets.push({
      name,
      description: description.trim(),
      required: required === true,
      unit: unit ?? null,
    })
  })
  return { secrets, problems }
}

/** Thrown by `readAppSecrets` when the declaration does not parse; `problems` lists each. */
export class AppSecretsError extends Error {
  constructor(problems) {
    super(`.rocketflare.json secrets: ${problems.join('; ')}`)
    this.name = 'AppSecretsError'
    this.problems = problems
  }
}

/**
 * The app's declared secrets, read from `<repoRoot>/.rocketflare.json`. `[]` when the file or the
 * key is absent; throws `AppSecretsError` when an entry is malformed (a tool must not guess).
 */
export function readAppSecrets(repoRoot) {
  const file = path.join(repoRoot, '.rocketflare.json')
  if (!fs.existsSync(file)) return []
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  const { secrets, problems } = validateAppSecrets(manifest?.[APP_SECRETS_KEY])
  if (problems.length) throw new AppSecretsError(problems)
  return secrets
}

/**
 * Why each declared secret cannot stand, as sentences: a name the kit or an installed plugin
 * already declares (`taken`: name → who), or a `[vars]` key of either toml (a secret is never one).
 */
export function appSecretIssues(secrets, { taken = {}, tomlVarKeys = [] } = {}) {
  const issues = []
  const vars = new Set(tomlVarKeys)
  for (const s of secrets) {
    if (taken[s.name])
      issues.push(
        `${s.name} is already declared by ${taken[s.name]}: drop it from .rocketflare.json secrets`
      )
    if (vars.has(s.name))
      issues.push(
        `${s.name} is a [vars] key in apps/web/wrangler*.toml: a secret is never a toml var — remove it from [vars] in both tomls and set it with \`pnpm provision secrets <env>\``
      )
  }
  return issues
}

/** Who declared a secret, for a line beside its name: `the app` or `the domain 'billing'`. */
export const appSecretOwner = s => (s.unit ? `the domain '${s.unit}'` : 'the app')

/**
 * `.dev.vars` against the declaration: `{ unset, notes }`. `unset` lists the declared names with
 * no value in `values` (the parsed `.dev.vars`); `notes` one `warning:` line per unset one,
 * naming it, its owner and what it is for, and never a value.
 */
export function devVarsSecretNotes(secrets, values) {
  const unset = secrets.filter(s => !(values[s.name] ?? '').trim())
  const notes = unset.map(
    s =>
      `warning: ${s.name} (${appSecretOwner(s)}${s.required ? ', required' : ''}) is unset in apps/web/.dev.vars — ${s.description}`
  )
  return { unset: unset.map(s => s.name), notes }
}

/**
 * `text` (a dotenv file) with a blank `NAME=` line, under a comment saying who declares it, for
 * every declared secret it does not assign at all: `{ text, added }`. Nothing already in the file
 * changes, so a re-run is a no-op. No value is ever written.
 */
export function withDeclaredSecretLines(text, secrets, { assigned }) {
  const absent = secrets.filter(s => !assigned.includes(s.name))
  if (absent.length === 0) return { text, added: [] }
  const lines = absent.map(
    s => `# ${appSecretOwner(s)}: ${s.description} (.rocketflare.json secrets)\n${s.name}=`
  )
  const head = (text ?? '').replace(/\n*$/, '\n')
  return {
    text: `${head === '\n' ? '' : head}${lines.join('\n')}\n`,
    added: absent.map(s => s.name),
  }
}
