/** The CLI's `status` — `getHealthRoute` on the configured server plus the local login state. */
import { getHealthRoute, healthResponseSchema } from '@rocketflare/kit-contracts/routes/health'
import chalk from 'chalk'
import { redactKey } from '../config'
import { type CommandContext, publicClient } from '../context'
import { neutralise } from '../output'
import { callRoute } from '../routes'

/** The answer `status` parses: the health contract's (`@rocketflare/kit-contracts/routes/health`). */
export const healthSchema = healthResponseSchema

export async function runStatus(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(publicClient(ctx), getHealthRoute, {})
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
