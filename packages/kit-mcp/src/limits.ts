/**
 * The MCP server's size and cache limits, apart from `server.ts` so that a module reached at Worker
 * startup (`internal/tools.ts`) can read them without pulling in the SDK, which `/mcp` loads on its
 * first call.
 */

/** One answer's ceiling. A client's model pays for every character, and pages a document itself. */
export const MCP_RESULT_MAX_CHARS = 60_000
/** One `get_document` window over MCP: more than chat's, far less than an agent run's. */
export const MCP_GET_DOCUMENT_MAX_CHARS = 20_000
/** How long a client may cache the tool list (it changes when an admin changes the settings). */
export const MCP_TOOL_LIST_TTL_MS = 60_000
