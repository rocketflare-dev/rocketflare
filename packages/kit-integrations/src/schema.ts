/**
 * kit-integrations' schema slice: installations, connections, their sealed credentials and the
 * refresh claims, act-as consents, the organisation's integration settings, the remote MCP
 * servers with their tool decisions, the inbound webhooks' endpoints and inbox, and the outbound webhooks' switches and delivery log. A
 * kit-integrations file imports its tables from here and kit-core's from
 * `@rocketflare/kit-core/schema`, never from the app's barrel. It adds no field to `users` or
 * `tenants`, so it has no relation part. `@rocketflare/kit-core/schema` explains the layout.
 */
export * from './tables/integrations'
export * from './tables/mcp'
export * from './tables/outbound'
export * from './tables/webhooks'
