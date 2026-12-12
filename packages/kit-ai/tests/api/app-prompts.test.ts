/**
 * The app's own prompt text (`AppPrompts`, F61), carried by the base unit
 * (`createKitAiUnit(appPrompts)`), over FIXTURE units so the claims hold in any app:
 *
 * - resolve order: a tenant's override, else the app's default for a kit prompt, else the kit's;
 *   then the appendix (the key's own, else `'*'`), interpolated with the rest;
 * - the override still wins over the app's default, and the appendix still follows it;
 * - Settings → Prompts (`listPrompts`): the app's default IS the prompt's default, the prompt stays
 *   core, and the appendix is shown as `appendedText`;
 * - an app that hands nothing changes nothing.
 */

import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { kitChatUnit } from '../../src/chat/unit'
import {
  CORE_PROMPT_REGISTRY,
  listPrompts,
  promptAppendix,
  promptRegistry,
  resolvePrompt,
} from '../../src/prompts/internal/registry'
import { promptOverrides } from '../../src/schema'
import { createKitAiUnit, kitAiUnit } from '../../src/unit'

const db = setupTestDatabase()

const APP_CHAT = 'App chat for {{tenantName}}.'
const units = [
  createKitAiUnit({
    defaults: { chat: APP_CHAT },
    appendix: { chat: 'Chat tail for {{tenantName}}.', '*': 'Every other prompt.' },
  }),
  kitChatUnit,
]
const plain = [kitAiUnit, kitChatUnit]

describe('the app’s own prompt text (AppPrompts)', () => {
  it('the app’s default replaces the kit’s for a kit prompt, and the appendix follows it', async () => {
    const tenant = await createTestTenant(db)
    expect(promptRegistry(units).chat.defaultText).toBe(APP_CHAT)
    expect(await resolvePrompt(db, units, tenant.id, 'chat', { tenantName: 'Acme' })).toBe(
      'App chat for Acme.\n\nChat tail for Acme.'
    )
    // `'*'` reaches a prompt the appendix does not name, after the kit's own default.
    expect(promptAppendix(units, 'chat-compaction')).toBe('Every other prompt.')
    expect(await resolvePrompt(db, units, tenant.id, 'chat-compaction')).toBe(
      `${CORE_PROMPT_REGISTRY['chat-compaction'].defaultText.trimEnd()}\n\nEvery other prompt.`
    )
  })

  it('a tenant’s override wins over the app’s default, and the appendix still applies', async () => {
    const tenant = await createTestTenant(db)
    await db
      .insert(promptOverrides)
      .values({ tenantId: tenant.id, key: 'chat', text: 'Ours, {{tenantName}}.' })
    expect(await resolvePrompt(db, units, tenant.id, 'chat', { tenantName: 'Acme' })).toBe(
      'Ours, Acme.\n\nChat tail for Acme.'
    )
  })

  it('Settings → Prompts shows the app’s default as the default, the prompt as core, and the appendix', async () => {
    const tenant = await createTestTenant(db)
    const chat = (await listPrompts(db, units, tenant.id)).find(p => p.definition.key === 'chat')
    expect(chat).toMatchObject({
      domain: 'core',
      isOverridden: false,
      effectiveText: APP_CHAT,
      appendedText: 'Chat tail for {{tenantName}}.',
    })
    expect(chat?.definition.defaultText).toBe(APP_CHAT)
  })

  it('an app that hands nothing resolves and lists the kit’s prompts unchanged', async () => {
    const tenant = await createTestTenant(db)
    expect(promptRegistry(plain).chat.defaultText).toBe(CORE_PROMPT_REGISTRY.chat.defaultText)
    expect(promptAppendix(plain, 'chat')).toBeNull()
    expect(await resolvePrompt(db, plain, tenant.id, 'chat-compaction')).toBe(
      CORE_PROMPT_REGISTRY['chat-compaction'].defaultText
    )
    const listed = await listPrompts(db, plain, tenant.id)
    expect(listed.every(p => p.appendedText === null)).toBe(true)
  })
})
