/**
 * Test runs only: one postgres.js client per URL, lent to every invocation.
 *
 * In production Hyperdrive keeps the server connections, so a client per invocation is cheap. A test
 * run has no pooler, and there each request paid for a new Postgres process. The test kit's setup
 * turns lending on; nothing a Worker runs does, and off is the default.
 */

/** What lending needs of a client; `../client.ts`, the driver seam, knows the rest. */
interface Client {
  end(options?: { timeout?: number }): Promise<void>
}

/** More than the tests of one file hold at once; opened only as they are needed. */
export const LENT_CONNECTIONS = 20

const clients = new Map<string, Client>()
let lending = false

/** The test kit's switch. */
export function lendClientsForTests(on: boolean): void {
  lending = on
}

/**
 * A borrower's view of the URL's client, or undefined when lending is off. What a borrower replaces
 * (`begin`, an instrumentation hook's wrapper) stays on its own view; ending it leaves the client open.
 */
export function borrowClient<C extends Client>(url: string, open: () => C): C | undefined {
  if (!lending) return undefined
  let client = clients.get(url)
  if (!client) {
    client = open()
    clients.set(url, client)
  }
  return Object.create(client, {
    end: { value: async () => {}, writable: true },
  }) as C
}

/** End every lent client. The next borrower opens a new one. */
export async function closeLentClients(): Promise<void> {
  const open = [...clients.values()]
  clients.clear()
  await Promise.all(open.map(client => client.end({ timeout: 5 }).catch(() => {})))
}
