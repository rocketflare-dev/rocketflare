/**
 * The inbound email conformance suite (`@testkit/conformance/platform/email`) over the kit's two
 * implementations: the Cloudflare one — the message Email Routing hands the Worker
 * (`MemoryForwardableEmail`, the binding fake of `ForwardableEmailMessage`) delivered through the
 * Worker's `email` entry (`emailHandler`) to a probe unit's handler, which keeps what it was handed
 * — and the in-memory message the test kit hands handler tests (`MemoryInboundEmail`). The probe
 * host opens no database: the handler touches none.
 */

import type { EmailHandler } from '@rocketflare/kit-core/email/internal/inbound'
import type { InboundEmail } from '@rocketflare/kit-core/platform/types'
import { MemoryInboundEmail } from '@rocketflare/kit-core/testing/internal/email'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { emailHandler } from '@rocketflare/kit-platform-cloudflare/email'
import { MemoryForwardableEmail } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createExecutionContext, createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import {
  type DeliveredEmail,
  describeEmail,
  type EmailImplementation,
} from '@testkit/conformance/platform/email'
import { loadConfig } from '@/config'
import { kit } from '@/kit'

const cloudflare: EmailImplementation = {
  name: 'Cloudflare Email Routing',
  async deliver(spec) {
    let received: InboundEmail | undefined
    const probe: EmailHandler = {
      localPart: '*',
      name: 'conformance-probe',
      async handle(message) {
        received = message
      },
    }
    const unit: CoreUnit = { id: 'conformance-probe', kind: 'plugin', emailHandlers: [probe] }
    const entry = emailHandler({
      units: [unit],
      contracts: kit.contracts,
      config: env => loadConfig(env),
      platform: kit.platform,
      database: () => ({ db: {} as never, close: async () => {} }),
    })
    const sent = new MemoryForwardableEmail(spec)
    await entry(
      sent as unknown as ForwardableEmailMessage,
      createTestEnv(),
      createExecutionContext()
    )
    if (!received) throw new Error('the email entry handed the handler nothing')
    return delivered(received, sent)
  },
}

const memory: EmailImplementation = {
  name: 'in-memory message',
  async deliver(spec) {
    const message = new MemoryInboundEmail(spec)
    return delivered(message, message)
  },
}

/** What the handler received, read back through the fake the runtime built. */
function delivered(
  message: InboundEmail,
  fake: Pick<MemoryInboundEmail, 'rejected' | 'forwarded'>
): DeliveredEmail {
  return { message, rejected: () => fake.rejected, forwarded: () => fake.forwarded }
}

describeEmail(cloudflare)
describeEmail(memory)
