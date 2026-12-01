/** `rocketflare status` — `GET /api/health` on the configured server plus the local login state. */
import chalk from 'chalk'
import { z } from 'zod'
import { redactKey } from '../config'
import { type CommandContext, publicClient } from '../context'
import { neutralise } from '../utils/output'

export const healthSchema = z
  .object({ status: z.string(), version: z.string().optional(), env: z.string().optional() })
  .passthrough()

export async function runStatus(ctx: CommandContext): Promise<void> {
  const { data, raw } = await publicClient(ctx).request('GET', '/api/health', {
    schema: healthSchema,
  })
  const loggedIn = Boolean(ctx.config.apiKey)
  ctx.out.data(
    {
      serverUrl: ctx.config.serverUrl,
      health: raw,
      loggedIn,
      tenantName: ctx.config.tenantName,
      user: ctx.config.user,
      apiKey: redactKey(ctx.config.apiKey, ctx.names),
    },
    () =>
      [
        `${chalk.bold('Server:')}  ${neutralise(ctx.config.serverUrl)} ${chalk.dim(`(from ${ctx.config.serverUrlSource})`)}`,
        `${chalk.bold('Health:')}  ${data.status === 'ok' ? chalk.green(data.status) : chalk.yellow(neutralise(data.status))}${data.version ? ` · v${neutralise(data.version)}` : ''}${data.env ? ` · ${neutralise(data.env)}` : ''}`,
        `${chalk.bold('Login:')}   ${
          loggedIn
            ? `${chalk.green('signed in')}${ctx.config.user?.email ? ` as ${neutralise(ctx.config.user.email)}` : ''}${ctx.config.tenantName ? ` · ${neutralise(ctx.config.tenantName)}` : ''} ${chalk.dim(`(key ${redactKey(ctx.config.apiKey, ctx.names)} from ${ctx.config.apiKeySource})`)}`
            : `${chalk.yellow('not signed in')} ${chalk.dim(`— run \`${ctx.binName} login\``)}`
        }`,
      ].join('\n')
  )
}
