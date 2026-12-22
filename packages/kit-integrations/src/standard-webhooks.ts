/**
 * Standard Webhooks (https://www.standardwebhooks.com/) for integrations: the verifier the
 * receiving route uses when a declaration brings no `verify` of its own, the signer for a target
 * that expects the scheme, and a fresh `whsec_` secret.
 *
 * The code is kit-core's (`identity/idp/internal/standard-webhooks.ts`): identity's events verify with it
 * there, and kit-core comes before this package, so it cannot import from here. This module is the
 * name integrations reach it by.
 */
export {
  newStandardWebhookSecret,
  signStandardWebhook,
  verifyStandardWebhook,
  WEBHOOK_TOLERANCE_S,
  webhookHeaders,
} from '@rocketflare/kit-core/identity/idp/internal/standard-webhooks'
