# `@rocketflare/kit-testkit/fixtures/mcp`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/mcp.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

MCP fixtures.

**Functions:** [`callMcpTool`](#callmcptool) · [`connectMcp`](#connectmcp) · [`enableMcp`](#enablemcp) · [`mcpClient`](#mcpclient) · [`mcpPost`](#mcppost) · [`mcpTestEnv`](#mcptestenv) · [`toolJson`](#tooljson)

**Constants:** [`TEST_MCP_CLIENT_ID`](#test_mcp_client_id)

**Interfaces:** [`McpToolCallResult`](#mcptoolcallresult) · [`TestMcpConnection`](#testmcpconnection)

## callMcpTool

function.

Call one tool over the REAL `/mcp` as `as` in `tenant`, the way a connected client would.

```ts
async function callMcpTool( db: McpDatabase, toolName: string, options: { as: string tenant: string args?: Record<string, unknown> scopes?: McpScope[] exposure?: UpdateMcpSettingsRequest['exposure'] exposedTools?: string[] env?: TestEnv } ): Promise<McpToolCallResult>
```

## connectMcp

function.

A live connection for `userId` in `tenantId` — what a completed consent leaves behind.

```ts
async function connectMcp( db: McpDatabase, env: TestEnv, input: { tenantId: string userId: string scopes?: McpScope[] /** Pin the grant to `/mcp/t/<slug>` instead of `/mcp`. */ slug?: string clientId?: string expiresAt?: Date } ): Promise<TestMcpConnection>
```

## enableMcp

function.

Turn MCP on for a tenant (plus any other settings), as an admin's PUT would.

```ts
async function enableMcp( db: McpDatabase, tenantId: string, userId: string, patch: UpdateMcpSettingsRequest = {} )
```

## mcpClient

function.

The SDK client over `request()` — the real app, a real JSON-RPC exchange in either era.

```ts
async function mcpClient( env: TestEnv, token: string, options: { path?: string; mode?: 'legacy' | 'auto' | { pin: string } } = {} ): Promise<Client>
```

## mcpPost

function.

One raw JSON-RPC POST, for the transport-level cases the SDK client would never send.

```ts
function mcpPost( env: TestEnv, path: string, body: unknown, headers: Record<string, string> = {} )
```

## mcpTestEnv

function.

A test env whose deployment ships the MCP server.

```ts
function mcpTestEnv(overrides: Record<string, unknown> = {}): TestEnv
```

## McpToolCallResult

interface.

What `callMcpTool` saw.

```ts
interface McpToolCallResult
```

- `listed: boolean` — The tool was in `tools/list` for this connection.
- `listing: Awaited<ReturnType<Client['listTools']>>['tools'][number] | null` — Its `tools/list` entry — name, title, annotations, schemas — when listed.
- `isError: boolean` — The call answered `isError` (a tool error — a limit, a refusal, an `ApiError`).
- `text: string | null` — The answer's text with the untrusted-data notice removed, or `null` when it was not listed.
- `json: unknown` — `text` parsed as JSON when it is JSON, else `null`.
- `structured: unknown` — `structuredContent`, when the tool declares an `outputSchema`.

## TEST_MCP_CLIENT_ID

const.

```ts
const TEST_MCP_CLIENT_ID = 'https://client.example.com/oauth/metadata.json'
```

## TestMcpConnection

interface.

```ts
interface TestMcpConnection
```

- `grant: McpGrantRow`
- `accessToken: string`
- `refreshToken: string`
- `path: string` — The path the grant is for.

## toolJson

function.

The text of a tool result with the untrusted-data notice line removed, parsed as JSON.

```ts
function toolJson<T = unknown>(result: unknown): T
```
