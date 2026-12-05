/**
 * `prompt_overrides` — a tenant's override of a registry prompt. PK (tenant, key); a row
 * exists ONLY when overridden, so reverting is a delete and the registry default needs no row.
 * `key` is a `PromptKey` from `prompts/internal/registry.ts` — text, not an enum, so a new prompt
 * is a registry entry and no migration. All runtime reads go through `resolvePrompt()`.
 *
 * `domain` + `visibility` say who may READ the prompt (`prompts/prompt-visibility.ts`), the same
 * pair `agent_runs` and `conversations` carry: `domain` is the unit whose registry entry it
 * overrides (`core` or the unit id), stamped at write; `visibility` is `tenant` (whoever may open
 * the unit) or `groups` (only members of a group holding a grant in the unit, plus its admins).
 */
import type { RowVisibility } from '@rocketflare/kit-contracts/org/domain-grants'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { relations } from 'drizzle-orm'
import { pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'

export const promptOverrides = pgTable(
  'prompt_overrides',
  {
    tenantId: tenantRef(tenants),
    key: text('key').notNull(),
    text: text('text').notNull(),
    /** The unit that registers `key` (`promptOwner`), else `core`. Stamped at write. */
    domain: text('domain').notNull().default('core'),
    /** `tenant` | `groups` — set by the admin who saves the override; defaulted from the unit's mode. */
    visibility: text('visibility').$type<RowVisibility>().notNull().default('tenant'),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    primaryKey({ name: 'prompt_overrides_pk', columns: [table.tenantId, table.key] }),
    tenantIsolation('prompt_overrides'),
  ]
)

export const promptOverridesRelations = relations(promptOverrides, ({ one }) => ({
  tenant: one(tenants, { fields: [promptOverrides.tenantId], references: [tenants.id] }),
  updatedBy: one(users, { fields: [promptOverrides.updatedByUserId], references: [users.id] }),
}))

export type PromptOverrideRow = typeof promptOverrides.$inferSelect
export type NewPromptOverrideRow = typeof promptOverrides.$inferInsert
