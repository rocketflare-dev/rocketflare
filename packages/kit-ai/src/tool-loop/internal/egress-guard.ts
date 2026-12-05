/**
 * The source rule on an egress tool (`Tool.egressGuard`) and the recorded acceptance
 * (`Tool.egressAccepted`): how a tool that requests a URL avoids the trifecta without asking a
 * person on every call. Pure, so the agent tool loop, chat and the MCP server judge a call here
 * and cannot disagree (docs/CONCEPTS.md §9 "The trifecta", `.claude/rules/kit/tools.md`).
 *
 * A URL is a request the Worker makes on the model's say-so, and its path and query can carry
 * anything the model has read. So a guarded tool runs without approval only when the EXACT URL
 * (after {@link normaliseEgressUrl}) came from a source the guard names, read from the run's or
 * the chat's own transcript:
 *
 * - `'user'` — what the person wrote (`requesterUrls`: their chat turns, or the run input they
 *   submitted themselves);
 * - a tool name — that tool's successful results, but only a tool in the same set that declares
 *   `egressAccepted` (a contracted provider, such as a search API) and is not the guarded tool
 *   itself. Only the string values of `url` keys in its JSON answer count, never a URL in a
 *   snippet or free text.
 *
 * Never a source, whatever a guard says: a link inside fetched content (the guarded tool's own
 * results — an attacker page that offers one link per letter cannot spell data out through them),
 * the model's own output, the system prompt, and any other tool's results (the knowledge tools
 * included). And every URL that carries a credential-like or long opaque query value, or a
 * user:password, is refused whatever its source.
 *
 * What an unsourced URL gets depends on the surface: an agent run asks a person once (the usual
 * approval flow); chat cannot ask, so the model reads a typed `egress_refused` result; MCP answers a
 * 403 `egress_refused` tool error. There is no tenant domain allowlist in the kit today, so none is
 * consulted.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { ChatMessage, ContentBlock } from '../../models/types'
import { normaliseRequesterUrl } from './requester-urls'

/**
 * A source rule on an egress tool that requests a URL. Declarative on purpose: the kit judges
 * every call against it, so the plugin's handler never decides for itself.
 */
export interface EgressGuard {
  /** The input field holding the URL the handler requests (`'url'`). */
  urlInput: string
  /**
   * Where that URL may come from without a person's approval: `'user'` (what the person wrote)
   * and the names of tools whose results count — each must declare `egressAccepted` and be in the
   * same set, or it is ignored.
   */
  urlFrom: readonly string[]
}

/** The facts the guard reads off a tool (a structural subset of `Tool`). */
export interface GuardedToolFacts {
  name: string
  egressGuard?: EgressGuard
  egressAccepted?: string
}

/** One earlier tool call, from a transcript or a chat's stored `toolCalls`. */
export interface EgressSourceCall {
  name: string
  result?: string
  isError?: boolean
}

/** What a surface knows about where URLs came from in this run or chat. */
export interface EgressProvenance {
  /** URLs the person wrote (`ToolCtx.requesterUrls`). */
  requesterUrls?: ReadonlySet<string>
  /** Earlier calls outside the transcript passed alongside (a chat's previous turns). */
  earlierCalls?: readonly EgressSourceCall[]
}

/** Why a guarded call may not run as it stands. */
export type EgressRefusalReason = 'unsourced' | 'credential' | 'no_url'

export type EgressVerdict =
  | { ok: true; url: string }
  | { ok: false; reason: EgressRefusalReason; url: string | null; message: string }

/** A recorded acceptance counts only with a reason. */
export const egressAcceptedReason = (tool: GuardedToolFacts): string | null =>
  typeof tool.egressAccepted === 'string' && tool.egressAccepted.trim()
    ? tool.egressAccepted.trim()
    : null

/** Does this egress tool answer the trifecta itself — a source rule or a recorded acceptance? */
export const answersTrifecta = (tool: GuardedToolFacts): boolean =>
  Boolean(tool.egressGuard) || egressAcceptedReason(tool) !== null

/** The one form two spellings of a URL share: parsed, `http(s)` only, no fragment. */
export const normaliseEgressUrl = normaliseRequesterUrl

/** Query parameter names that carry a credential, whatever their value looks like. */
const CREDENTIAL_PARAM =
  /(^|[_.-])(token|access_?token|refresh_?token|id_?token|api_?key|apikey|key|secret|client_?secret|password|passwd|pwd|pass|auth|authorization|bearer|session|session_?id|sid|sig|signature|credential|credentials|jwt|otp)([_.-]|$)/i
/** A value with no spaces, long enough to be a key, a token or encoded data. */
const OPAQUE_VALUE = /^[A-Za-z0-9+/=_\-.~%]{32,}$/
/** A JSON Web Token: three base64url segments. */
const JWT_VALUE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/

/**
 * Why `url` may never be requested, whatever its source — or null. A user:password, a query
 * parameter named like a credential, a JWT, or a long opaque value (≥ 32 characters of no spaces
 * with both letters and digits): the shapes a planted instruction uses to carry data or a secret
 * out in a URL.
 */
export function urlCredentialProblem(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'it is not a URL'
  }
  if (url.username || url.password) return 'it carries a user name or password'
  for (const [name, value] of url.searchParams) {
    if (CREDENTIAL_PARAM.test(name)) return `its query parameter '${name}' names a credential`
    if (JWT_VALUE.test(value)) return `its query parameter '${name}' carries a token`
    if (OPAQUE_VALUE.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value)) {
      return `its query parameter '${name}' carries a long opaque value`
    }
  }
  return null
}

/** The string values of `url` keys anywhere in a JSON answer (depth- and count-bounded). */
export function resultUrls(text: string | undefined): string[] {
  if (!text) return []
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  const out: string[] = []
  const walk = (node: unknown, depth: number) => {
    if (depth > 6 || out.length >= 200 || !node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1)
      return
    }
    for (const [key, item] of Object.entries(node)) {
      if (key === 'url' && typeof item === 'string') {
        const url = normaliseEgressUrl(item)
        if (url) out.push(url)
      } else walk(item, depth + 1)
    }
  }
  walk(value, 0)
  return out
}

/** Every answered tool call in a transcript, in order: the `tool_use` name joined to its result. */
export function transcriptCalls(messages: readonly ChatMessage[]): EgressSourceCall[] {
  const names = new Map<string, string>()
  const out: EgressSourceCall[] = []
  for (const message of messages) {
    if (typeof message.content === 'string') continue
    for (const block of message.content as ContentBlock[]) {
      if (block.type === 'tool_use') names.set(block.id, block.name)
      else if (block.type === 'tool_result') {
        const name = names.get(block.toolUseId)
        if (name) out.push({ name, result: block.content, isError: block.isError })
      }
    }
  }
  return out
}

/**
 * The tools whose results are a source for `guarded`: named in its `urlFrom`, in `set`, declaring
 * a recorded acceptance, and not the guarded tool itself.
 */
export function sourceTools(
  guarded: GuardedToolFacts,
  set: ReadonlyMap<string, GuardedToolFacts>
): Set<string> {
  const out = new Set<string>()
  for (const name of guarded.egressGuard?.urlFrom ?? []) {
    if (name === 'user' || name === guarded.name) continue
    const tool = set.get(name)
    if (tool && egressAcceptedReason(tool) !== null) out.add(name)
  }
  return out
}

/** The URLs `guarded` may request without approval, from the provenance and the transcript calls. */
export function sourcedUrls(
  guarded: GuardedToolFacts,
  set: ReadonlyMap<string, GuardedToolFacts>,
  provenance: EgressProvenance,
  calls: readonly EgressSourceCall[]
): Set<string> {
  const out = new Set<string>()
  if (guarded.egressGuard?.urlFrom.includes('user')) {
    for (const url of provenance.requesterUrls ?? []) out.add(url)
  }
  const sources = sourceTools(guarded, set)
  if (sources.size === 0) return out
  for (const call of [...(provenance.earlierCalls ?? []), ...calls]) {
    if (call.isError || !sources.has(call.name)) continue
    for (const url of resultUrls(call.result)) out.add(url)
  }
  return out
}

/**
 * One call of a guarded tool judged: may it run as it stands? `input` has passed the tool's
 * schema. A missing URL field, a credential in the URL or an unsourced URL is a refusal; what a
 * surface does with `unsourced` is its own (an agent run asks a person).
 */
export function judgeEgressCall(
  tool: GuardedToolFacts,
  input: unknown,
  sourced: () => ReadonlySet<string>
): EgressVerdict {
  const guard = tool.egressGuard
  const raw =
    guard && input && typeof input === 'object'
      ? (input as Record<string, unknown>)[guard.urlInput]
      : undefined
  const url = typeof raw === 'string' ? normaliseEgressUrl(raw.trim()) : null
  if (!url) {
    return {
      ok: false,
      reason: 'no_url',
      url: null,
      message: `${tool.name} was not given an http(s) URL in '${guard?.urlInput ?? 'url'}'.`,
    }
  }
  const credential = urlCredentialProblem(url)
  if (credential) {
    return {
      ok: false,
      reason: 'credential',
      url,
      message: `${tool.name} may not request ${url}: ${credential}. Such a URL is never requested.`,
    }
  }
  if (!sourced().has(url)) {
    const from = describeSources(tool)
    return {
      ok: false,
      reason: 'unsourced',
      url,
      message: `${tool.name} may request only a URL ${from}, exactly as given; ${url} is not one.`,
    }
  }
  return { ok: true, url }
}

/** "the person wrote or web_search returned in this conversation" — for messages. */
export function describeSources(tool: GuardedToolFacts): string {
  const parts = (tool.egressGuard?.urlFrom ?? []).map(s =>
    s === 'user' ? 'the person wrote' : `${s} returned`
  )
  return parts.length ? `${parts.join(' or ')} in this conversation` : 'nobody gave'
}

/** The typed result chat's model reads for a refused call (a result, never a thrown error). */
export function egressRefusalResult(tool: GuardedToolFacts, verdict: EgressVerdict): string {
  if (verdict.ok) return ''
  return JSON.stringify({
    error: ERROR_CODES.egressRefused,
    reason: verdict.reason,
    tool: tool.name,
    url: verdict.url,
    message: verdict.message,
    hint:
      verdict.reason === 'unsourced'
        ? `Use a URL ${describeSources(tool)}, or ask the person to paste the link. Do not rebuild or edit a URL.`
        : 'Do not try this URL again; tell the person why it was not requested.',
  })
}

/** The question an agent run's approver is asked for an unsourced URL. */
export function egressApprovalMessage(tool: GuardedToolFacts, url: string): string {
  return (
    `${tool.name} wants to request ${url}, a URL nobody gave it in this run (it may request ` +
    `without asking only a URL ${describeSources(tool).replace(' in this conversation', '')}). ` +
    'Allow this one request?'
  )
}
