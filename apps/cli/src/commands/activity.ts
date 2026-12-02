/** The CLI's `activity list [--page] [--page-size] [--type]` — `listActivityRoute` (admin+). */
// EXAMPLE (surface `example-cli-commands` in .rocketflare.json): one of the three read-list
// commands that document the pattern. Delete the ones you do not want — `docs/ADAPTING.md` §2.
import { listActivityRoute } from '@rocketflare/shared/routes/activity'
import { type CommandContext, requireClient } from '../context'
import { callRoute } from '../routes'
import { formatDate, formatPagination, renderTable } from '../utils/output'

export interface ActivityListOptions {
  page?: number
  pageSize?: number
  type?: string
}

/** The answer `activity list` parses: the contract's. */
export const activityListSchema = listActivityRoute.response

export async function runActivityList(
  ctx: CommandContext,
  options: ActivityListOptions = {}
): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listActivityRoute, {
    query: { page: options.page, pageSize: options.pageSize, type: options.type },
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'When', value: e => formatDate(e.createdAt) },
      { header: 'Type', value: e => e.type },
      { header: 'Actor', value: e => e.actor?.email ?? e.userId ?? 'system' },
      {
        header: 'Subject',
        value: e => (e.subjectType ? `${e.subjectType}:${e.subjectId ?? '-'}` : '-'),
      },
    ])
  )
  ctx.out.text(formatPagination(data.pagination))
}
