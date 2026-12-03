/** The CLI's `members list [--page] [--page-size]` — `listMembersRoute` (`@rocketflare/kit-contracts/routes/members`). */
// One of the three read-list commands that document the pattern. The command is the kit's; its
// registration in `src/cli.ts` is an example (surface `example-cli-commands` in .rocketflare.json),
// which `pnpm examples remove example-cli-commands` takes out, leaving this file.
import { listMembersRoute } from '@rocketflare/kit-contracts/routes/members'
import { type CommandContext, requireClient } from '../context'
import { formatDate, formatPagination, renderTable } from '../output'
import { callRoute } from '../routes'

interface ListOptions {
  page?: number
  pageSize?: number
}

/** The answer `members list` parses: the contract's. */
export const membersListSchema = listMembersRoute.response

export async function runMembersList(
  ctx: CommandContext,
  options: ListOptions = {}
): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listMembersRoute, {
    query: { page: options.page, pageSize: options.pageSize },
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Email', value: m => m.email ?? '-' },
      { header: 'Name', value: m => m.name },
      { header: 'Role', value: m => m.role },
      { header: 'Joined', value: m => formatDate(m.joinedAt) },
      { header: 'Last login', value: m => formatDate(m.lastLoginAt) },
    ])
  )
  ctx.out.text(formatPagination(data.pagination))
}
