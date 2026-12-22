/**
 * The request headers MCP 2026-07-28 mirrors from the body (Streamable HTTP, "Request Metadata"),
 * pure of the network: the value encoding, and a tool's `x-mcp-header` parameters.
 *
 * - **A value goes on the wire plain** only when it is visible ASCII or inner spaces, with no
 *   whitespace at either end and not shaped like the sentinel; anything else is
 *   `=?base64?<UTF-8, Base64>?=`. Used for `Mcp-Name` and every `Mcp-Param-{Name}`.
 * - **`x-mcp-header`** names a parameter the client must mirror as `Mcp-Param-{Name}`. A tool whose
 *   annotation breaks a rule (empty, not an RFC 9110 token, a duplicate ignoring case, on a type
 *   other than string, integer or boolean, or reached through anything but `properties`) is
 *   invalid as a whole: `tools/list` leaves it out, and a call refuses it.
 */

/** RFC 9110 `tchar`, one or more. */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const SENTINEL = /^=\?base64\?.*\?=$/s
const MAX_SAFE = Number.MAX_SAFE_INTEGER

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function base64Utf8(value: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** `value` as a header value: plain when it is safe, else the Base64 sentinel form. */
export function encodeMcpHeaderValue(value: string): string {
  let plain = value === value.trim() && !SENTINEL.test(value)
  for (let i = 0; plain && i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code > 0x7e) plain = false
  }
  return plain ? value : `=?base64?${base64Utf8(value)}?=`
}

/** One mirrored parameter: where its value is in the arguments, and the header's name part. */
export interface McpHeaderParam {
  readonly path: readonly string[]
  readonly header: string
  readonly type: 'string' | 'integer' | 'boolean'
}

export type McpHeaderParams =
  | { readonly ok: true; readonly params: readonly McpHeaderParam[] }
  | { readonly ok: false; readonly reason: string }

/**
 * The `x-mcp-header` parameters of a tool's input schema, or why the tool is invalid. Every node
 * of the schema is visited, so an annotation under `items`, a composition, a conditional or a
 * definition is found and refused, not missed.
 */
export function mcpHeaderParams(schema: unknown): McpHeaderParams {
  const params: McpHeaderParam[] = []
  const seen = new Set<string>()
  let problem: string | null = null

  // `reachable` holds the property path while every step so far was `properties` → name.
  const visit = (node: unknown, reachable: readonly string[] | null, depth: number): void => {
    if (problem || depth > 64) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, null, depth + 1)
      return
    }
    if (!isObject(node)) return
    if ('x-mcp-header' in node) {
      const header = node['x-mcp-header']
      if (!reachable || reachable.length === 0) {
        problem = 'x-mcp-header on a parameter not reached through properties alone'
        return
      }
      if (typeof header !== 'string' || header === '') {
        problem = 'an empty x-mcp-header'
        return
      }
      if (!TOKEN.test(header)) {
        problem = 'an x-mcp-header that is not an HTTP token'
        return
      }
      const lower = header.toLowerCase()
      if (seen.has(lower)) {
        problem = 'two parameters with the same x-mcp-header'
        return
      }
      seen.add(lower)
      const type = node.type
      if (type !== 'string' && type !== 'integer' && type !== 'boolean') {
        problem = 'x-mcp-header on a parameter that is not a string, integer or boolean'
        return
      }
      params.push({ path: reachable, header, type })
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && isObject(value) && reachable) {
        for (const [name, child] of Object.entries(value)) {
          visit(child, [...reachable, name], depth + 1)
        }
      } else if (key === 'properties' && isObject(value)) {
        for (const child of Object.values(value)) visit(child, null, depth + 1)
      } else if (key !== 'x-mcp-header') {
        visit(value, null, depth + 1)
      }
    }
  }
  visit(schema, [], 0)
  return problem ? { ok: false, reason: problem } : { ok: true, params }
}

/**
 * The `Mcp-Param-{Name}` headers for a call of a tool whose parameters are `params`: each value
 * present at its exact path, converted and encoded. A null or absent value has no header. An
 * integer outside the safe range, or a value of another type than declared, is not mirrored: the
 * server refuses the call itself (`HeaderMismatch`), which is the honest answer.
 */
export function mcpParamHeaders(
  params: readonly McpHeaderParam[],
  args: Record<string, unknown>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const param of params) {
    let value: unknown = args
    for (const step of param.path) value = isObject(value) ? value[step] : undefined
    if (value === undefined || value === null) continue
    let text: string | null = null
    if (param.type === 'string' && typeof value === 'string') text = value
    if (param.type === 'boolean' && typeof value === 'boolean') text = value ? 'true' : 'false'
    if (
      param.type === 'integer' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      Math.abs(value) <= MAX_SAFE
    ) {
      text = String(value)
    }
    if (text !== null) out[`mcp-param-${param.header}`] = encodeMcpHeaderValue(text)
  }
  return out
}
