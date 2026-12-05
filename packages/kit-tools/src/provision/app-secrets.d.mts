/** Hand-written types for `app-secrets.mjs` (no `allowJs`). */
export interface AppSecret {
  readonly name: string
  readonly description: string
  readonly required: boolean
  /** The domain that reads it, or null for the app's own. */
  readonly unit: string | null
}
export const APP_SECRETS_KEY: 'secrets'
export const SECRET_NAME_RE: RegExp
export function validateAppSecrets(raw: unknown): { secrets: AppSecret[]; problems: string[] }
export class AppSecretsError extends Error {
  readonly problems: string[]
  constructor(problems: string[])
}
export function readAppSecrets(repoRoot: string): AppSecret[]
export function appSecretIssues(
  secrets: readonly AppSecret[],
  options?: { taken?: Readonly<Record<string, string>>; tomlVarKeys?: readonly string[] }
): string[]
export function appSecretOwner(secret: AppSecret): string
export function devVarsSecretNotes(
  secrets: readonly AppSecret[],
  values: Readonly<Record<string, string>>
): { unset: string[]; notes: string[] }
export function withDeclaredSecretLines(
  text: string,
  secrets: readonly AppSecret[],
  options: { assigned: readonly string[] }
): { text: string; added: string[] }
export const PROVISIONING_TOKENS: readonly string[]
export const KIT_WORKER_SECRETS: readonly string[]
export const KIT_CONFIG_KEYS: readonly string[]
export const WELL_KNOWN_CREDENTIAL_NAMES: readonly string[]
export const WELL_KNOWN_CREDENTIAL_PREFIXES: readonly string[]
export const ALLOWED_SECRET_NAMES_KEY: 'allowedSecretNames'
export function reservedSecretNameProblem(
  name: string,
  options?: { allowed?: readonly string[]; by?: string }
): string | null
export function readAllowedSecretNames(repoRoot: string): string[]
export function declaredSecretProblems(options?: {
  pluginSecrets?: ReadonlyArray<{ plugin: string; key: string }>
  appSecrets?: readonly AppSecret[]
  tomlVarKeys?: readonly string[]
  allowed?: readonly string[]
  domainIds?: readonly string[] | null
}): string[]
