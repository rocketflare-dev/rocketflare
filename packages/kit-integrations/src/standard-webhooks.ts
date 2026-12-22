/**
 * Standard Webhooks (https://www.standardwebhooks.com/) for integrations: the verifier the
 * receiving route uses when a declaration brings no `verify` of its own, the signer for a target
 * that expects the scheme, and a fresh `whsec_` secret.
 *
 * The code is kit-core's (`identity/idp/internal/standard-webhooks.ts`): identity's events verify with it
 * there, and kit-core comes before this package, so it cannot import from here. This module is the
 * name integrations reach it by.
 */
import { signStandardWebhook } from '@rocketflare/kit-core/identity/idp/internal/standard-webhooks'

/**
 * For an outbound handler whose target expects Standard Webhooks: `standardWebhooks.sign(secret, id,
 * timestamp, body)` is async: it answers a Promise of the `webhook-id`, `webhook-timestamp` and
 * `webhook-signature` headers to send with `body` (the exact string sent), so `await` it. Use `ctx.deliveryId` as the id: it is the same on every
 * retry, so the target can deduplicate.
 */
export const standardWebhooks = {
  sign: (secret: string, id: string, timestamp: Date, body: string) =>
    signStandardWebhook(secret, { id, body, timestamp }),
}

export {
  newStandardWebhookSecret,
  signStandardWebhook,
  verifyStandardWebhook,
  WEBHOOK_TOLERANCE_S,
  webhookHeaders,
} from '@rocketflare/kit-core/identity/idp/internal/standard-webhooks'
