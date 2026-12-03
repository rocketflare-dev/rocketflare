/**
 * The inbound email member of the platform seam, without a database. What every runtime's message
 * keeps (the envelope, the headers, the raw bytes, a bounce, a forward) is the conformance suite's
 * (`@testkit/conformance/platform/email`, run by `platform-email-conformance.test.ts`); which
 * handler a message reaches is kit-core's dispatch (`tests/api/email-inbound.test.ts`). Here, the
 * Cloudflare detail: the Worker's `email` entry hands the handler the runtime's OWN message, not a
 * copy, so a plugin's handler can use a member the neutral type does not name (`reply`).
 */

import type { EmailHandler } from '@rocketflare/kit-core/email/internal/inbound'
import type { InboundEmail } from '@rocketflare/kit-core/platform/types'
import { emailHandler } from '@rocketflare/kit-platform-cloudflare/email'
import {
  createExecutionContext,
  createTestEnv,
  MemoryForwardableEmail,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

describe('Cloudflare: the email entry', () => {
  it('hands the handler the runtime’s own message, its own members reachable', async () => {
    let received: InboundEmail | undefined
    const keep: EmailHandler = {
      localPart: 'receipts',
      name: 'keep',
      async handle(message) {
        received = message
      },
    }
    const entry = emailHandler({
      units: [{ id: 'probe', kind: 'plugin', emailHandlers: [keep] }],
      contracts: kit.contracts,
      config: kit.config,
      platform: kit.platform,
      database: () => ({ db: {} as never, close: async () => {} }),
    })
    const message = new MemoryForwardableEmail({
      from: 'a@example.org',
      to: 'receipts@example.com',
      raw: 'Subject: hi\r\n\r\nbody',
    })
    await entry(
      message as unknown as ForwardableEmailMessage,
      createTestEnv(),
      createExecutionContext()
    )
    expect(received).toBe(message)
    await (received as unknown as ForwardableEmailMessage).reply({} as EmailMessage)
    expect(message.replies).toHaveLength(1)
  })
})
