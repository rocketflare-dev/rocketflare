/**
 * kit-mcp's schema slice: the MCP server's grants, tokens and tool calls, and the OAuth
 * authorization server's clients and requests. A kit-mcp file imports its tables from here and
 * kit-core's from `@rocketflare/kit-core/schema`, never from the app's barrel. It adds no field to
 * `users` or `tenants`, so it has no relation part. `@rocketflare/kit-core/schema` explains the
 * layout.
 */
export * from './tables/mcp'
export * from './tables/oauth'
