/**
 * Every place in the kit's source that steps past row-level security on an organisation's handle
 * (`asDatabaseOwner`, `ownerDatabase`: docs/RLS.md), with why it must. A new one is a design
 * decision: it reads or writes with only its own predicate between organisations.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sourceFiles, WEB_ROOT } from '@rocketflare/kit-testkit/fixtures/source-files'
import { expect, it } from 'vitest'

const ALLOWED: Readonly<Record<string, string>> = {
  'kit-core/src/activity/internal/activity-writer.ts':
    'the name and email of a platform admin who acted here without being a member',
  'kit-core/src/events/internal/notification-events.ts':
    "re-scopes at once to the notification's organisation, which an admin console's decision may not share",
  'kit-core/src/http/middleware/auth.ts': 'a credential is read before any organisation is known',
  'kit-core/src/http/middleware/public-site-look.ts':
    "limits the site's own renderer to the host's organisation, whoever's handle asks",
  'kit-core/src/http/middleware/public-site-auth.ts':
    'signing in on a public site: the emailed link and the session belong to no organisation',
  'kit-core/src/http/middleware/public-site-visits.ts':
    "extending a visitor's session, a table the app role may not touch; keyed by its id",
  'kit-core/src/http/route-helpers.ts':
    'withAccountAuth: what a person belongs to spans organisations',
  'kit-core/src/identity/internal/former-external.ts':
    'whether anything still needs an account is asked of every organisation; keyed by the person',
  'kit-core/src/identity/sessions/internal/site-sessions.ts':
    'sessions are a table the app role may not touch; each query names the host and its organisation',
  'kit-core/src/identity/sign-in/internal/site-access.ts':
    'whether an email has an account, and its emailed links, belong to no organisation; each query names its own',
  'kit-core/src/identity/sign-in/site-links.ts':
    'ending the emailed links of a membership or a block, in a table the app role may not touch',
  'kit-core/src/identity/sign-in/site-redemption.ts':
    'the person using a link may be new, and is in no organisation yet; each query names its own',
  'kit-core/src/identity/sign-in/sso-policy.ts':
    'whether an email must use single sign-on is asked of every organisation; unseen would mean no',
  'kit-core/src/org/end-membership.ts':
    'removing a member ends or unpins their session, a table the app role may not touch, and marks an account it no longer sees',
  'kit-core/src/org/internal/public-site-tenant.ts':
    "a public host's organisation is the one its config names by id, not the caller's",
  'kit-core/src/org/internal/tenant-creation.ts':
    'the ownership limit counts every organisation a person owns; which organisation owns a public surface',
  'kit-core/src/org/invitations.ts':
    "the issuer's platform flag decides, after they may have left; the update names its tenant. The invited account is locked, by its address, and not read",
  'kit-core/src/org/tenant-admin.ts': "a person's own list of organisations",
  'kit-core/src/org/tenants.ts': 'a slug is unique across organisations; only its id is read',
  'kit-mcp/src/admin.ts':
    "a person's own connections, in every organisation; keyed by their user id",
  'kit-mcp/src/connections.ts': 'the names of registered clients, which belong to the deployment',
  'kit-sdk/src/identity.ts':
    "people, identity links and sessions are accounts, not one organisation's",
}

it('only the listed files step past row-level security, and each listed one does', () => {
  const found = sourceFiles()
    .filter(file => !/kit-testkit\/|kit-core\/src\/db\/client\.ts$/.test(file))
    .filter(file => {
      const code = readFileSync(path.join(WEB_ROOT, file), 'utf8').replace(/^\s*(\*|\/\/).*$/gm, '')
      return /\b(asDatabaseOwner|ownerDatabase)\s*\(/.test(code)
    })
    .map(file => file.replace(/^.*?packages\//, ''))
    .sort()
  expect(found, 'say why in ALLOWED, or scope the work').toEqual(Object.keys(ALLOWED).sort())
})
