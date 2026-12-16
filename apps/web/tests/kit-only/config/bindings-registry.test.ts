/**
 * The app's bindings reach kit code through the type registry (`src/env.ts` registers
 * `AppBindings` as `KitRegistry['bindings']`), and every type that hands `env` on is the same type
 * it was when it named `Cloudflare.Env` directly.
 *
 * The `expectTypeOf` block is the proof and runs in `pnpm typecheck`, not in vitest: an
 * augmentation that is not loaded fails nothing at run time, it silently turns every binding into
 * `unknown`. The run-time half checks the programs that must load `src/env.ts` still name it.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppContext, AppEnv, AppVariables } from '@rocketflare/kit-core/http/types'
import type { AgentCtx, ToolCtx } from '@rocketflare/kit-sdk/ai'
import type { EmailCtx, EmailHandler } from '@rocketflare/kit-sdk/email'
import type { EventCtx } from '@rocketflare/kit-sdk/emit'
import type { DurableObjectBindings } from '@rocketflare/kit-sdk/events'
import type { DetachedCtx, RequestCtx } from '@rocketflare/kit-sdk/http'
import type { CronCtx, JobCtx, TenantCronCtx } from '@rocketflare/kit-sdk/jobs'
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import type { PublicCtx } from '@rocketflare/kit-sdk/public'
import type { PluginBindings, PluginContext } from '@rocketflare/kit-sdk/types'
import type { PluginConfirmedUpload } from '@rocketflare/kit-sdk/uploads'
import type { StepCtx, WorkflowCtx } from '@rocketflare/kit-sdk/workflow'
import type { Context } from 'hono'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AppBindings } from '@/env'

/**
 * What `AppBindings` was before it moved to `src/env.ts`, spelled out again here, with the `EMAIL`
 * `send_email` binding 0.52.0 added (`EMAIL_SENDER=cloudflare`).
 */
type Before = Cloudflare.Env & { HYPERDRIVE?: Hyperdrive; EMAIL?: SendEmail }

type Hooks = NonNullable<AnyServerPlugin['hooks']>

describe('the registered bindings', () => {
  it('are the app’s binding type, not the empty fallback', () => {
    expectTypeOf<AppBindings>().toEqualTypeOf<Before>()
    expectTypeOf<RegisteredBindings>().toEqualTypeOf<AppBindings>()
    // Spot checks a degraded registry would fail: each would be `unknown`.
    expectTypeOf<RegisteredBindings['JOBS_QUEUE']>().toEqualTypeOf<Queue>()
    expectTypeOf<RegisteredBindings['FILES']>().toEqualTypeOf<R2Bucket>()
    expectTypeOf<RegisteredBindings['AI']>().toEqualTypeOf<Ai>()
    // HYPERDRIVE and EMAIL are required once a copy's toml declares their block (`provision
    // --driver postgres`, `EMAIL_SENDER=cloudflare`) and optional before: never pin the toml.
    expectTypeOf<RegisteredBindings['HYPERDRIVE']>().toEqualTypeOf<AppBindings['HYPERDRIVE']>()
    expectTypeOf<RegisteredBindings['HYPERDRIVE']>().toExtend<Hyperdrive | undefined>()
    expectTypeOf<RegisteredBindings['EMAIL']>().toEqualTypeOf<AppBindings['EMAIL']>()
    expectTypeOf<RegisteredBindings['EMAIL']>().toExtend<SendEmail | undefined>()
  })

  it('leave every carrier that hands `env` on the type it was', () => {
    expectTypeOf<PluginBindings>().toEqualTypeOf<Before>()
    expectTypeOf<DurableObjectBindings>().toEqualTypeOf<Before>()
    expectTypeOf<AppEnv>().toEqualTypeOf<{ Bindings: Before; Variables: AppVariables }>()
    expectTypeOf<AppContext>().toEqualTypeOf<
      Context<{ Bindings: Before; Variables: AppVariables }>
    >()
    expectTypeOf<AppContext['env']>().toEqualTypeOf<Before>()
    // The kit's own dispatch contexts (a job's, a cron task's, an email's) hand on the registered
    // bindings too: kit-core's own test (`packages/kit-core/tests/config/dispatch-bindings.test.ts`).
    // The plugin-facing contexts: plugins in other repositories compile against these.
    expectTypeOf<PluginContext['env']>().toEqualTypeOf<Before>()
    expectTypeOf<RequestCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<DetachedCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<JobCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<CronCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<TenantCronCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<EmailCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<EventCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<PublicCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<StepCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<WorkflowCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<ToolCtx['env']>().toEqualTypeOf<Before>()
    expectTypeOf<AgentCtx['env']>().toEqualTypeOf<Before>()
    // A plugin's hooks receive the same `env`.
    expectTypeOf<Parameters<NonNullable<Hooks['onTenantDeleting']>>[2]>().toEqualTypeOf<Before>()
    expectTypeOf<Parameters<NonNullable<Hooks['onTenantDeleted']>>[2]>().toEqualTypeOf<Before>()
    expectTypeOf<
      Parameters<NonNullable<Hooks['onTenantStatusChanged']>>[3]
    >().toEqualTypeOf<Before>()
    expectTypeOf<Parameters<NonNullable<Hooks['onUnitToggled']>>[3]>().toEqualTypeOf<Before>()
    // What a plugin narrows with still narrows to the platform type.
    expectTypeOf<Pick<PluginBindings, 'AI'>>().toEqualTypeOf<{ AI: Ai }>()
  })

  it('hand a plugin’s email handler the runtime’s own message', () => {
    // The slot's message is the registered `emailMessage` (`src/env.ts`), as it was when the
    // plugin API named `ForwardableEmailMessage` itself: a handler passing it on still compiles.
    expectTypeOf<Parameters<EmailHandler['handle']>[0]>().toEqualTypeOf<ForwardableEmailMessage>()
    const passOn = (_message: ForwardableEmailMessage) => Promise.resolve()
    const handler: EmailHandler = {
      localPart: 'receipts',
      name: 'receipts',
      handle: async message => passOn(message),
    }
    type Slot = NonNullable<AnyServerPlugin['emailHandlers']>[number]
    expectTypeOf(handler).toExtend<Slot>()
    expectTypeOf<Parameters<Slot['handle']>[0]>().toEqualTypeOf<ForwardableEmailMessage>()
  })

  it('hand a plugin upload target’s deprecated raw bucket over as the runtime’s', () => {
    expectTypeOf<PluginConfirmedUpload['bucket']>().toEqualTypeOf<R2Bucket>()
  })

  it('are registered in every program that compiles the app’s code', () => {
    const web = path.resolve(import.meta.dirname, '../../..')
    const tsconfig = (rel: string) =>
      JSON.parse(readFileSync(path.join(web, rel), 'utf8')) as { include: string[] }
    // The web app compiles all of `src/`; the eval kit, where the app keeps it, compiles what it
    // imports, so it names the registering file itself.
    expect(tsconfig('tsconfig.json').include).toContain('src/**/*')
    if (existsSync(path.join(web, '../evals/tsconfig.json')))
      expect(tsconfig('../evals/tsconfig.json').include).toContain('../web/src/env.ts')
  })
})
