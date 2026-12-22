/**
 * How the SDK's contexts get `ctx.integrations` (see `./integrations`): the kit's client code is
 * loaded on the first call, so a context that never reaches an integration pays nothing, and the
 * actor it passes down is the CONTEXT's own, never one the plugin names.
 */

import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type {
  BackgroundIntegrations,
  ContextActor,
  ContextIntegrations,
} from '@rocketflare/kit-integrations/client/context'
import type { IntegrationUnit } from '@rocketflare/kit-integrations/registry'

/** What a context knows that the client needs; `who` is read at each call. */
export interface ContextIntegrationsInput {
  readonly db: unknown
  readonly config: unknown
  readonly units: readonly unknown[]
  readonly tracer?: Tracer | undefined
  readonly who: () => ContextActor
  readonly features: (tenantId: string) => Promise<readonly string[]>
}

async function load(input: ContextIntegrationsInput) {
  const { contextIntegrations, backgroundIntegrations } = await import(
    '@rocketflare/kit-integrations/client/context'
  )
  const seen = new Map<string, Promise<readonly string[]>>()
  const deps = {
    env: {
      db: input.db as never,
      cfg: input.config as never,
      units: input.units as readonly IntegrationUnit[],
      ...(input.tracer && { tracer: input.tracer }),
    },
    get who() {
      return input.who()
    },
    features: (tenantId: string) => {
      let features = seen.get(tenantId)
      if (!features) {
        features = input.features(tenantId)
        seen.set(tenantId, features)
      }
      return features
    },
  }
  return { contextIntegrations, backgroundIntegrations, deps }
}

/** Loads the kit's client code on first use, once per context. */
function loader(input: ContextIntegrationsInput) {
  let started: ReturnType<typeof load> | undefined
  return () => {
    started ??= load(input)
    return started
  }
}

/** For a context bound to an organisation (a tool, an event handler, an agent run). */
export function boundIntegrations(
  input: ContextIntegrationsInput,
  tenantId: string
): ContextIntegrations {
  const ready = loader(input)
  return {
    client: async target => {
      const { contextIntegrations, deps } = await ready()
      return contextIntegrations(deps, tenantId).client(target)
    },
    resolveConnection: async target => {
      const { contextIntegrations, deps } = await ready()
      return contextIntegrations(deps, tenantId).resolveConnection(target)
    },
    mcp: target => ({
      listTools: async () => {
        const { contextIntegrations, deps } = await ready()
        return contextIntegrations(deps, tenantId).mcp(target).listTools()
      },
      callTool: async (name, args) => {
        const { contextIntegrations, deps } = await ready()
        return contextIntegrations(deps, tenantId).mcp(target).callTool(name, args)
      },
    }),
  }
}

/** For a job or a cron task, which names the organisation per call. */
export function backgroundContextIntegrations(
  input: ContextIntegrationsInput
): BackgroundIntegrations {
  const ready = loader(input)
  return {
    client: async target => {
      const { backgroundIntegrations, deps } = await ready()
      return backgroundIntegrations(deps).client(target)
    },
    resolveConnection: async target => {
      const { backgroundIntegrations, deps } = await ready()
      return backgroundIntegrations(deps).resolveConnection(target)
    },
    mcp: (target, options) => ({
      listTools: async () => {
        const { backgroundIntegrations, deps } = await ready()
        return backgroundIntegrations(deps).mcp(target, options).listTools()
      },
      callTool: async (name, args) => {
        const { backgroundIntegrations, deps } = await ready()
        return backgroundIntegrations(deps).mcp(target, options).callTool(name, args)
      },
    }),
  }
}

export type { ContextActor }
