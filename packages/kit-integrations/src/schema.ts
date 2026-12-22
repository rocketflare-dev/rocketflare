/**
 * kit-integrations' schema slice: installations, connections, their sealed credentials and the
 * refresh claims, act-as consents, the organisation's integration settings and the remote MCP
 * servers with their tool decisions. A kit-integrations file imports its tables from here and kit-core's from
 * `@rocketflare/kit-core/schema`, never from the app's barrel. It adds no field to `users` or
 * `tenants`, so it has no relation part. `@rocketflare/kit-core/schema` explains the layout.
 */
export * from './tables/integrations'
export * from './tables/mcp'
