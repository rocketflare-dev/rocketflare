/**
 * The CLI's `groups list` / `groups members <id>` / `groups grants` — `listGroupsRoute`,
 * `getGroupRoute` and `listDomainGrantsRoute`, all `manage Group` (admin+), parsed with their
 * contracts.
 *
 * Read-only on purpose: creating a group is a decision about who sees what, and the confirmation
 * the web UI gives before a delete narrows access has no honest one-line equivalent here.
 */
import { listDomainGrantsRoute } from '@rocketflare/kit-contracts/routes/domain-grants'
import { getGroupRoute, listGroupsRoute } from '@rocketflare/kit-contracts/routes/groups'
import { type CommandContext, requireClient } from '../context'
import { callRoute } from '../routes'
import { formatDate, renderTable } from '../output'

export async function runGroupsList(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listGroupsRoute, {})
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Type', value: g => g.typeName },
      { header: 'Group', value: g => g.name },
      { header: 'People', value: g => String(g.memberCount) },
      { header: 'Id', value: g => g.id },
    ])
  )
}

export async function runGroupMembers(ctx: CommandContext, groupId: string): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), getGroupRoute, {
    params: { id: groupId },
  })
  ctx.out.data(raw, () =>
    renderTable(data.members, [
      { header: 'Email', value: m => m.email },
      { header: 'Name', value: m => m.name },
      { header: 'Added', value: m => formatDate(m.addedAt) },
    ])
  )
}

/** Which groups hold which role in which domain or plugin. Granting is done in the web app. */
export async function runGroupGrants(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listDomainGrantsRoute, {})
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Domain', value: g => g.domain },
      { header: 'Type', value: g => g.groupTypeName },
      { header: 'Group', value: g => g.groupName },
      { header: 'Role', value: g => g.role },
      { header: 'Since', value: g => formatDate(g.createdAt) },
    ])
  )
}
