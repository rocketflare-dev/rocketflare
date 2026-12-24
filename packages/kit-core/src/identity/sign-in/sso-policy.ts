/**
 * "SSO required" per email domain. Core cannot know which domains an organisation has put behind
 * single sign-on — the connections, and the DNS proof that a domain is theirs, live in a plugin —
 * so it ASKS: every installed plugin's `ServerPlugin.ssoPolicy(db, email, { config })` answers
 * `{ required: true, methodId }` ("my connection claims this domain; send them to my login method
 * `methodId`") or `null`.
 *
 * Pure over the plugin list, like `plugin-login-methods.ts`: `units/sso.ts` binds the unit list,
 * `packages/kit-testkit/checks/config/plugins.test.ts` passes a fixture. Called once per sign-in ATTEMPT — the magic-link
 * request and verify, the OAuth/OIDC callback, dev login and a plugin's `identityFor().signIn` —
 * never per request: a session, once minted, is trusted until it ends.
 *
 * The decisions, each a security property:
 *
 * - **A policy that throws FAILS CLOSED for that email** (logged at `error`). A claim the plugin
 *   could not answer is treated as a claim with no known method: the kit's own methods are refused
 *   with `sso_required`, the plugin's own sign-in still works. Failing open would let anyone who
 *   can make the policy throw (a malformed address, a slow database) take the magic-link door
 *   past an organisation that closed it. The lock-out is bounded by the break-glass below.
 * - **Break-glass: `BOOTSTRAP_ADMIN_EMAILS` are exempt.** Those addresses are written in the
 *   deployment's config, which only an operator can change, so a misconfigured or broken
 *   connection can never lock the operator out of the console that would fix it. The policy is
 *   still evaluated for them, and a bypassed claim is logged at `warn`. Nothing else is exempt —
 *   not `is_global_admin` (a database flag, which the connection's own tenancy could grant).
 * - **Only a CLAIMING plugin's sign-in is exempt.** `identityFor(c, id).signIn` passes when `id`
 *   is one of the plugins that claimed the email; a different plugin's IdP asserting the same
 *   address is refused like the kit's own methods, so a second tenant's connection cannot
 *   sidestep the first's requirement. A plugin holding several tenants' connections has its
 *   `ssoPolicy` name the one that claims the address (`connectionId`), and `signIn` must then come
 *   through that connection too, so the plugin boundary is not the only boundary between tenants.
 *   When the sign-in involves several addresses (asserted, account), each must be claimed by the
 *   signing-in connection: one claimed address does not cover another's requirement.
 * - **A claim made for an organisation where the plugin is OFF is dropped.** A requirement that
 *   names its `tenantId` is ignored (logged at `warn`) while the claiming plugin is turned off
 *   for that organisation in Settings → Domains: the plugin's own sign-in refuses there
 *   (`identityFor().signIn`, `domain_unavailable`), so keeping the claim would leave its people —
 *   the admin who would turn it back on included — with no way in. A claim without `tenantId`
 *   cannot be gated and stands. The switch read failing keeps the claim (fail closed).
 * - **`methodId` is checked** against the claiming plugin's own `loginMethods(cfg)`; one it does
 *   not declare keeps the requirement and drops the hint (logged), so the login page never routes
 *   a person to a button that does not exist.
 */

import type { CoreConfig } from '../../config'
import type { AppConfig } from '../../config/registry'
import { asAppConfig } from '../../config/registry'
import type { Database, KitDatabase } from '../../db/client'
import { asAppDatabase, asDatabaseOwner } from '../../db/client'
import type { Logger } from '../../observability/logger'
import { isUnitOff } from '../../org/internal/domain-switch'
import { isBootstrapAdmin } from '../admission'
import {
  type PluginLoginMethodDeclaration,
  pluginLoginMethods,
} from './internal/plugin-login-methods'

/** What a plugin's `ssoPolicy` answers for an email whose domain one of its connections claims. */
export interface SsoRequirement {
  required: true
  /** One of the plugin's OWN `loginMethods(cfg)` ids (not namespaced): where to send the person. */
  methodId: string
  /** The connection's display name ("Acme SSO") — used in the "use single sign-on" email and logs. */
  label?: string
  /**
   * WHICH connection claims the address, for a plugin holding several. When set, only an
   * `identityFor(c, id).signIn` passing the same `connectionId` satisfies the requirement.
   */
  connectionId?: string
  /**
   * The organisation whose connection claims the address. Set it: while this plugin is turned off
   * for that organisation (Settings → Domains), the kit drops the claim, so the kit's own methods
   * sign its people in again.
   */
  tenantId?: string
}

export type SsoPolicy = (
  db: Database,
  email: string,
  ctx: { config: AppConfig }
) => Promise<SsoRequirement | null>

interface SsoPolicySource {
  shared: { id: string }
  ssoPolicy?: SsoPolicy
  loginMethods?: (cfg: AppConfig) => readonly PluginLoginMethodDeclaration[]
}

/** One plugin's claim on the email. */
export interface SsoClaim {
  pluginId: string
  /** `<plugin id>:<method id>` as `GET /auth/methods` names it, or null when unknown. */
  method: string | null
  label?: string
  /** The claiming connection, when the plugin named one (`SsoRequirement.connectionId`). */
  connectionId?: string
  /** The address this claim is on, when the sign-in involved several (`evaluateSsoPolicyForAll`). */
  address?: string
  /** The policy threw (or answered something malformed): fail-closed, not a real answer. */
  failed?: true
}

export type SsoDecision =
  | { required: false; bypassed?: 'bootstrap_admin' }
  | { required: true; claims: SsoClaim[]; method: string | null; label?: string }

export const NOT_REQUIRED: SsoDecision = { required: false }

/**
 * The SSO question as a capability, already bound to the app's unit list, a database and a
 * logger: the identity flows take one and never import the unit list. The app binds it from
 * `ssoDecisionFor` (`units/sso.ts`): `emails => ssoDecisionFor(db, cfg, emails, logger)`.
 */
export type SsoCheck = (emails: readonly (string | null | undefined)[]) => Promise<SsoDecision>

type SsoLogger = Pick<Logger, 'warn' | 'error'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isRequirement(value: unknown): value is SsoRequirement {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { required?: unknown }).required === true &&
    typeof (value as { methodId?: unknown }).methodId === 'string' &&
    ['string', 'undefined'].includes(typeof (value as { connectionId?: unknown }).connectionId) &&
    ['string', 'undefined'].includes(typeof (value as { tenantId?: unknown }).tenantId)
  )
}

async function claimOf(
  plugin: SsoPolicySource & { ssoPolicy: SsoPolicy },
  db: KitDatabase,
  cfg: CoreConfig,
  email: string,
  logger?: SsoLogger
): Promise<SsoClaim | null> {
  const pluginId = plugin.shared.id
  let answer: unknown
  try {
    answer = await plugin.ssoPolicy(asAppDatabase(db), email, { config: asAppConfig(cfg) })
  } catch (err) {
    logger?.error({ err, plugin: pluginId }, 'ssoPolicy threw; failing closed for this email')
    return { pluginId, method: null, failed: true }
  }
  if (answer === null || answer === undefined) return null
  if (!isRequirement(answer)) {
    logger?.error({ plugin: pluginId }, 'ssoPolicy answered neither null nor a requirement')
    return { pluginId, method: null, failed: true }
  }
  if (answer.tenantId !== undefined && (await claimantOff(db, answer.tenantId, pluginId, logger))) {
    logger?.warn(
      { plugin: pluginId, tenantId: answer.tenantId },
      'ssoPolicy claim dropped: the plugin is turned off for that organisation'
    )
    return null
  }
  const method = `${pluginId}:${answer.methodId}`
  const offered = pluginLoginMethods([plugin], cfg, logger).some(m => m.id === method)
  if (!offered) {
    logger?.warn(
      { plugin: pluginId, methodId: answer.methodId },
      'ssoPolicy named a login method the plugin does not offer; requirement kept, hint dropped'
    )
  }
  return {
    pluginId,
    method: offered ? method : null,
    ...(answer.label ? { label: answer.label } : {}),
    ...(answer.connectionId ? { connectionId: answer.connectionId } : {}),
  }
}

/** Is the claiming plugin off for the claim's organisation? A failed read keeps the claim. */
async function claimantOff(
  db: KitDatabase,
  tenantId: string,
  pluginId: string,
  logger?: SsoLogger
): Promise<boolean> {
  if (!UUID.test(tenantId)) return false
  try {
    return await isUnitOff(db, tenantId, pluginId)
  } catch (err) {
    logger?.error({ err, plugin: pluginId }, 'ssoPolicy: the switch read failed; claim kept')
    return false
  }
}

/**
 * Ask every installed plugin whether `email` must sign in through single sign-on. Plugins are
 * asked in parallel; the routing hint is the first claim (barrel order) that has a method.
 */
export async function evaluateSsoPolicy(
  plugins: readonly SsoPolicySource[],
  db: KitDatabase,
  cfg: CoreConfig,
  email: string,
  logger?: SsoLogger
): Promise<SsoDecision> {
  const asking = plugins.filter(
    (p): p is SsoPolicySource & { ssoPolicy: SsoPolicy } => typeof p.ssoPolicy === 'function'
  )
  if (asking.length === 0) return NOT_REQUIRED
  const normalised = email.trim().toLowerCase()
  // Past row-level security, whoever asks: the domain may be another organisation's, and one that
  // cannot be seen reads as "no requirement", which would let the person in.
  const claims = (
    await asDatabaseOwner(db, everywhere =>
      Promise.all(asking.map(p => claimOf(p, everywhere, cfg, normalised, logger)))
    )
  ).filter((c): c is SsoClaim => c !== null)
  if (claims.length === 0) return NOT_REQUIRED
  if (isBootstrapAdmin(cfg, normalised)) {
    logger?.warn(
      { plugins: claims.map(c => c.pluginId) },
      'SSO required for a BOOTSTRAP_ADMIN_EMAILS address: bypassed (break-glass)'
    )
    return { required: false, bypassed: 'bootstrap_admin' }
  }
  const routed = claims.find(c => c.method !== null)
  return {
    required: true,
    claims,
    method: routed?.method ?? null,
    ...(routed?.label ? { label: routed.label } : {}),
  }
}

/** Every distinct address of the sign-in (the asserted one, the account's), evaluated once each. */
export async function evaluateSsoPolicyForAll(
  plugins: readonly SsoPolicySource[],
  db: KitDatabase,
  cfg: CoreConfig,
  emails: readonly (string | null | undefined)[],
  logger?: SsoLogger
): Promise<SsoDecision> {
  const distinct = [
    ...new Set(emails.filter((e): e is string => Boolean(e)).map(e => e.trim().toLowerCase())),
  ]
  const decisions = await Promise.all(
    distinct.map(e => evaluateSsoPolicy(plugins, db, cfg, e, logger))
  )
  const required = decisions.flatMap((d, i) =>
    d.required ? [{ ...d, claims: d.claims.map(c => ({ ...c, address: distinct[i] })) }] : []
  )
  if (required.length === 0) return decisions[0] ?? NOT_REQUIRED
  const claims = required.flatMap(d => d.claims)
  const routed = required.find(d => d.method !== null)
  return {
    required: true,
    claims,
    method: routed?.method ?? null,
    ...(routed?.label ? { label: routed.label } : {}),
  }
}

/**
 * May this sign-in proceed? `core` is every kit method (magic link, Google, Microsoft, OIDC, dev
 * login); `{ pluginId, connectionId }` is that plugin's `identityFor().signIn`. It passes only when
 * every address the sign-in involves is claimed by that plugin AND, for a claim that names a
 * connection, by that connection; a claim with no connection is any of the plugin's.
 */
export function ssoAllows(
  decision: SsoDecision,
  via: 'core' | { pluginId: string; connectionId?: string }
): boolean {
  if (!decision.required) return true
  if (via === 'core') return false
  const held = (c: SsoClaim) =>
    c.pluginId === via.pluginId && (!c.connectionId || c.connectionId === via.connectionId)
  const addresses = new Set(decision.claims.map(c => c.address))
  return [...addresses].every(a => decision.claims.some(c => c.address === a && held(c)))
}

/**
 * `/login?error=sso_required[&method=<plugin id>:<method id>][&returnUrl=…][&email=…]`. The label
 * is never put in the URL: anyone can craft a login URL, so the page shows the label of the method
 * it looked up in `GET /auth/methods`, never text from the query string.
 */
export function ssoRequiredLoginPath(
  decision: SsoDecision,
  extra: { returnUrl?: string | null; email?: string | null } = {}
): string {
  const params = new URLSearchParams({ error: 'sso_required' })
  if (decision.required && decision.method) params.set('method', decision.method)
  if (extra.returnUrl && extra.returnUrl !== '/') params.set('returnUrl', extra.returnUrl)
  if (extra.email) params.set('email', extra.email)
  return `/login?${params.toString()}`
}
