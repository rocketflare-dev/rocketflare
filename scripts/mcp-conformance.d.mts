/** Types for `scripts/mcp-conformance.mjs`: the MCP conformance suite against the remote MCP client. */
export const MCP_CONFORMANCE_REVISIONS: readonly string[]
export function runConformance(revision: string): Promise<{ ok: boolean; output: string }>
