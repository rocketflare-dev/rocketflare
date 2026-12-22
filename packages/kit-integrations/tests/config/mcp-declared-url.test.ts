/**
 * A declared MCP integration on an admin-entered address: the address keeps the path it was
 * entered with, as `client.fetch('/x')` does, so `path` is appended to it, never put in its place.
 */
import { describe, expect, it } from 'vitest'
import { declaredMcpUrl, isDeclaredMcp } from '../../src/client/mcp-declared'
import { defineIntegration, noAuth } from '../../src/define'

function declared(path?: string) {
  const def = defineIntegration({
    kind: 'mcp',
    id: 'hosted',
    title: 'Hosted',
    description: 'A vendor each customer hosts.',
    hosts: [],
    baseUrl: { by: 'admin', label: 'Address' },
    ...(path !== undefined && { path }),
    auth: [noAuth],
    ownership: 'org',
    tools: [{ name: 'search' }],
  })
  if (!isDeclaredMcp(def)) throw new Error('not a declared MCP integration')
  return def
}

describe('a declared MCP server under the admin’s address', () => {
  it('U1 path joins an origin as before, and is appended to an address entered with a path', () => {
    expect(declaredMcpUrl(declared('/mcp'), 'https://acme.example.com')).toBe(
      'https://acme.example.com/mcp'
    )
    expect(declaredMcpUrl(declared('/mcp'), 'https://acme.example.com/tenant-7')).toBe(
      'https://acme.example.com/tenant-7/mcp'
    )
    // The entered query is not carried onto a path, as for client.fetch('/x').
    expect(declaredMcpUrl(declared('/mcp'), 'https://acme.example.com/t?token=x')).toBe(
      'https://acme.example.com/t/mcp'
    )
  })

  it('U2 with no path, the server is the address as entered', () => {
    expect(declaredMcpUrl(declared(), 'https://acme.example.com')).toBe('https://acme.example.com/')
    expect(declaredMcpUrl(declared(), 'https://acme.example.com/srv/mcp')).toBe(
      'https://acme.example.com/srv/mcp'
    )
  })
})
