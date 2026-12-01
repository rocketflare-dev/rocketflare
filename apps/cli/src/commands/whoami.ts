/** `rocketflare whoami` — who the stored key belongs to (`/api/me`) and its tenant (`/api/tenant`). */
import chalk from 'chalk'
import { whoAmI } from '../auth'
import { redactKey } from '../config'
import { type CommandContext, requireClient } from '../context'
import { neutralise } from '../utils/output'

export async function runWhoami(ctx: CommandContext): Promise<void> {
  const client = requireClient(ctx)
  const { user, tenant, raw } = await whoAmI(client)
  const tenantName = tenant?.name ?? ctx.config.tenantName
  const tenantId = tenant?.id ?? ctx.config.tenantId
  ctx.out.data(
    {
      user: raw.me,
      tenant: raw.tenant,
      serverUrl: ctx.config.serverUrl,
      apiKey: redactKey(ctx.config.apiKey, ctx.names),
      apiKeySource: ctx.config.apiKeySource,
    },
    () =>
      [
        `${chalk.bold('User:')}    ${neutralise(user.name ?? '-')} <${neutralise(user.email ?? '-')}>${user.isGlobalAdmin ? chalk.magenta(' (global admin)') : ''}`,
        `${chalk.bold('Tenant:')}  ${neutralise(tenantName ?? '-')}${tenantId ? chalk.dim(` (${neutralise(tenantId)})`) : ''}`,
        `${chalk.bold('Server:')}  ${neutralise(ctx.config.serverUrl)}`,
        `${chalk.bold('API key:')} ${redactKey(ctx.config.apiKey, ctx.names)} ${chalk.dim(`(from ${ctx.config.apiKeySource})`)}`,
      ].join('\n')
  )
}
