/** What the model calls a remote tool: the connection's short name once, never twice. */
import { describe, expect, it } from 'vitest'
import { mcpAgentToolName } from '../../src/client/mcp-tool-shape'

describe('remote tool names', () => {
  it('R1 prefix the short name once: a tool the server already named that way keeps its name', () => {
    expect(mcpAgentToolName('acme', 'search')).toBe('acme_search')
    expect(mcpAgentToolName('fling', 'fling_list')).toBe('fling_list')
    // Only the whole short name and its separator count, not a lookalike.
    expect(mcpAgentToolName('fling', 'flingthing')).toBe('fling_flingthing')
    expect(mcpAgentToolName('acme', 'do it!')).toBe('acme_do_it_')
  })
})
