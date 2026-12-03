/** The CLI's `keys list` — `listApiKeysRoute`; accepts a bare array or a paginated envelope of `apiKeySchema`. */
// One of the three read-list commands that document the pattern. The command is the kit's; its
// registration in `src/cli.ts` is an example (surface `example-cli-commands` in .rocketflare.json),
// which `pnpm examples remove example-cli-commands` takes out, leaving this file.
import { listApiKeysRoute } from '@rocketflare/kit-contracts/routes/keys'
import { type CommandContext, requireClient } from '../context'
import { callRoute } from '../routes'
import { formatDate, formatPagination, renderTable } from '../output'

/** The answer `keys list` parses: the contract's. */
export const keysListSchema = listApiKeysRoute.response

export async function runKeysList(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listApiKeysRoute, {})
  const items = Array.isArray(data) ? data : data.items
  ctx.out.data(raw, () =>
    renderTable(items, [
      { header: 'Name', value: k => k.name },
      { header: 'Prefix', value: k => k.keyPrefix },
      { header: 'Scopes', value: k => k.scopes.join(',') },
      { header: 'Created', value: k => formatDate(k.createdAt) },
      { header: 'Last used', value: k => formatDate(k.lastUsedAt) },
      { header: 'Expires', value: k => formatDate(k.expiresAt) },
      { header: 'Revoked', value: k => formatDate(k.revokedAt) },
    ])
  )
  if (!Array.isArray(data)) ctx.out.text(formatPagination(data.pagination))
}
