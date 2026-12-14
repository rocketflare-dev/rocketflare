// The test kit's fixture app: a snapshot of the kit's `apps/web/src/env.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's runtime bindings: the one place the web app names its platform's binding type, and
 * the entry that hands it to the kit through the type registry. It registers the app's schema
 * type for `db/client.ts` the same way, at the end.
 *
 * Kit code types `env` as `RegisteredBindings` (`@rocketflare/shared/kit/registry`), which is this
 * file's `AppBindings` in the app and a read-only record of unknowns in a package compiled alone.
 * Types only. The augmentation below applies to every program that loads this file: the web app's
 * `tsconfig.json` includes all of `src/`, the eval kit's names it, and any program that includes
 * `worker-configuration.d.ts` reaches it through `src/worker.ts` (the generated file imports the
 * Worker entry, which imports `AppBindings` from here). A program that loads neither sees every
 * binding as `unknown`; the kit's own bindings-registry test fails if the web app's does.
 */

declare global {
  namespace Cloudflare {
    /**
     * `AI` is declared here as well as by `wrangler types` so that the type exists in BOTH toml
     * states: a copy that removes `[ai]` from both tomls (the zero-spend switch) regenerates a
     * `worker-configuration.d.ts` with no `AI`, and every `c.env` handed to `cloudflareAi` would
     * then fail TypeScript's weak-type check (TS2559). With `[ai]` present the two declarations are
     * identical and merge. The runtime value is absent there, and locally under
     * `DEV_WORKERS_AI=off` (`packages/kit-tools/src/setup/dev-ai.mjs`) — read it only in `platform/cloudflare/ai.ts`
     * (`AI?`); kit code holds `platform.ai` / `platform.converter`, null without it.
     */
    interface Env {
      AI: Ai
    }
  }
}

/**
 * The generated `Cloudflare.Env` plus the two bindings the tomls ship without, so `wrangler types`
 * omits them: `HYPERDRIVE` (`DATABASE_DRIVER = "postgres"`) and the `send_email` binding `EMAIL`
 * (`EMAIL_SENDER = "cloudflare"`, read only in `platform/cloudflare/mailer.ts`). A copy on either
 * has it. Optional either way.
 */
export type AppBindings = Cloudflare.Env & { HYPERDRIVE?: Hyperdrive; EMAIL?: SendEmail }

// Augment the module that DECLARES `KitRegistry`: augmenting one that re-exports it is TS2664.
// `emailMessage` is what a plugin's email handler receives: the runtime's message as it arrived;
// `objectBucket` the raw bucket a plugin upload target's deprecated `bucket` still hands over.
declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    bindings: AppBindings
    emailMessage: ForwardableEmailMessage
    objectBucket: R2Bucket
  }
}

// The app's whole schema, for `Database` (`db/client.ts`): the kit's tables, the app's domains' and
// the installed plugins'. The value itself is handed to the openers (`kit.database`). kit-ai's
// tables are added whole: its code stays in the app whichever of its units `src/kit.ts` registers,
// and compiles against its own tables. A copy that leaves out chat or knowledge drops that unit's
// slice from `db/schema/index.ts`, so its tables leave the value and the DDL; nothing runs the
// left-out unit's code, and no other code may read its tables. The type keeps them (taking them out
// fails the kit's own compile: kit-ai's and kit-agents' code reads them), so a `db.query.<table>`
// of a removed unit's table still compiles and fails when run; a table imported from `@/db/schema`
// fails to compile. The removal recipes (`pnpm examples remove feature-chat|feature-knowledge`)
// say so in their steps.
declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: typeof import('./db/schema') & typeof import('@rocketflare/kit-ai/schema')
  }
}

// The app's config type, for `AppConfig` (`kit-config/registry.ts`): what `src/config.ts`'s
// composition of the packages' slices and the app's own parses to. The loader is `kit.config`.
declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: import('./config').ComposedConfig
  }
}
