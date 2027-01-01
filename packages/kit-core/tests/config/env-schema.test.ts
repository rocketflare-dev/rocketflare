import { BRAND } from '@kit-app/brand'
import {
  ConfigError,
  configuredOAuthProviders,
  hasEmail,
  hasOidc,
  isIdpManaged,
  isOidcOnly,
  loadConfig,
  oauthRedirectUri,
} from '@kit-app/config'
import { describe, expect, it } from 'vitest'
import { RecordingMailer } from '../../src/testing/internal/email'

const base = {
  APP_ENV: 'development',
  APP_URL: 'http://localhost:3001',
}

describe('loadConfig', () => {
  it('rejects a missing APP_URL and names the key', () => {
    expect(() => loadConfig({ APP_ENV: 'development' })).toThrow(ConfigError)
    expect(() => loadConfig({ APP_ENV: 'development' })).toThrow(/APP_URL/)
  })

  it('rejects bad enum values', () => {
    expect(() => loadConfig({ ...base, APP_ENV: 'prod' })).toThrow(/APP_ENV/)
    expect(() => loadConfig({ ...base, SIGNUP_MODE: 'anyone' })).toThrow(/SIGNUP_MODE/)
    expect(() => loadConfig({ ...base, TENANT_SCOPE_MODE: 'pin' })).toThrow(/TENANT_SCOPE_MODE/)
  })

  it('accepts the .env.test-shaped environment', () => {
    const cfg = loadConfig(process.env)
    expect(cfg.APP_URL).toBe('http://localhost:3001')
    expect(cfg.LOG_LEVEL).toBe('silent')
    // A copy's .env.test may say single; either is the .env.test shape.
    expect(['multi', 'single']).toContain(cfg.TENANCY_MODE)
    expect(cfg.SIGNUP_MODE).toBe('invite_only')
    expect(cfg.TENANT_SCOPE_MODE).toBe('enforce')
    expect(configuredOAuthProviders(cfg)).toEqual(['google', 'microsoft'])
  })

  it('applies defaults for optional vars', () => {
    const cfg = loadConfig(base)
    // The app's name (`src/brand.ts`), the default its config composes: the kit's in the kit.
    expect(cfg.APP_NAME).toBe(BRAND.name)
    expect(cfg.RELEASE_VERSION).toBe('dev')
    expect(cfg.LOG_LEVEL).toBe('info')
    expect(cfg.BOOTSTRAP_ADMIN_EMAILS).toEqual([])
    expect(hasEmail(cfg)).toBe(false)
    expect(configuredOAuthProviders(cfg)).toEqual([])
  })

  it('parses BOOTSTRAP_ADMIN_EMAILS as a lower-cased csv list', () => {
    const cfg = loadConfig({
      ...base,
      BOOTSTRAP_ADMIN_EMAILS: ' Ada@Example.com, bob@example.com ,',
    })
    expect(cfg.BOOTSTRAP_ADMIN_EMAILS).toEqual(['ada@example.com', 'bob@example.com'])
    expect(() => loadConfig({ ...base, BOOTSTRAP_ADMIN_EMAILS: 'not-an-email' })).toThrow(
      /BOOTSTRAP_ADMIN_EMAILS/
    )
  })

  it('treats empty-string secrets as unset and enforces minimum key lengths', () => {
    expect(loadConfig({ ...base, RESEND_API_KEY: '' }).RESEND_API_KEY).toBeUndefined()
    expect(loadConfig({ ...base, OAUTH_ENCRYPTION_KEY: '' }).OAUTH_ENCRYPTION_KEY).toBeUndefined()
    expect(() => loadConfig({ ...base, OAUTH_ENCRYPTION_KEY: 'short' })).toThrow(
      /OAUTH_ENCRYPTION_KEY/
    )
  })

  it('EMAIL_SENDER names the sender: resend when missing or blank, else resend or cloudflare', () => {
    expect(loadConfig(base).EMAIL_SENDER).toBe('resend')
    expect(loadConfig({ ...base, EMAIL_SENDER: ' ' }).EMAIL_SENDER).toBe('resend')
    expect(loadConfig({ ...base, EMAIL_SENDER: 'cloudflare' }).EMAIL_SENDER).toBe('cloudflare')
    expect(() => loadConfig({ ...base, EMAIL_SENDER: 'sendgrid' })).toThrow(/EMAIL_SENDER/)
  })

  it('DATA_JURISDICTION is unset when missing or blank, else a jurisdiction Cloudflare names', () => {
    expect(loadConfig(base).DATA_JURISDICTION).toBeUndefined()
    expect(loadConfig({ ...base, DATA_JURISDICTION: '' }).DATA_JURISDICTION).toBeUndefined()
    for (const j of ['eu', 'us', 'fedramp'])
      expect(loadConfig({ ...base, DATA_JURISDICTION: j }).DATA_JURISDICTION).toBe(j)
    for (const bad of ['uk', 'EU', 'fedramp-high'])
      expect(() => loadConfig({ ...base, DATA_JURISDICTION: bad }), bad).toThrow(
        /DATA_JURISDICTION/
      )
  })

  it('EMAIL_REPLY_TO is one bare address, trimmed; none when missing or blank', () => {
    expect(loadConfig(base).EMAIL_REPLY_TO).toBeUndefined()
    expect(loadConfig({ ...base, EMAIL_REPLY_TO: ' ' }).EMAIL_REPLY_TO).toBeUndefined()
    expect(loadConfig({ ...base, EMAIL_REPLY_TO: ' help@example.test ' }).EMAIL_REPLY_TO).toBe(
      'help@example.test'
    )
    for (const value of ['Help <help@example.test>', 'a@example.test, b@example.test', 'help']) {
      expect(() => loadConfig({ ...base, EMAIL_REPLY_TO: value })).toThrow(/EMAIL_REPLY_TO/)
    }
  })

  it('hasEmail follows EMAIL_SENDER: the Resend key under resend, the platform mailer under cloudflare', () => {
    const mailer = new RecordingMailer()
    const resend = loadConfig({ ...base, RESEND_API_KEY: 're_test_123' })
    expect(hasEmail(resend)).toBe(true)
    expect(hasEmail(loadConfig(base), mailer)).toBe(false)
    const cloudflare = loadConfig({ ...base, EMAIL_SENDER: 'cloudflare', RESEND_API_KEY: 're_x' })
    expect(hasEmail(cloudflare)).toBe(false)
    expect(hasEmail(cloudflare, null)).toBe(false)
    expect(hasEmail(cloudflare, mailer)).toBe(true)
  })

  it('leaves the branding unset unless a deployment declares it', () => {
    const cfg = loadConfig({ ...base, APP_TAGLINE: '  ', LOGIN_PANEL_ART: '', APP_LOGO_URL: '' })
    expect(cfg.APP_TAGLINE).toBeUndefined()
    expect(cfg.LOGIN_PANEL_ART).toBeUndefined()
    expect(cfg.APP_LOGO_URL).toBeUndefined()
    expect(cfg.APP_FAVICON_URL).toBeUndefined()
  })

  it('reads the tagline, the panel art and the mark from [vars]', () => {
    const cfg = loadConfig({
      ...base,
      APP_TAGLINE: ' Rooms, guests, done. ',
      LOGIN_PANEL_ART: 'type',
      APP_LOGO_URL: 'https://cdn.example.com/mark.svg',
      APP_FAVICON_URL: '/brand/favicon.svg',
    })
    expect(cfg.APP_TAGLINE).toBe('Rooms, guests, done.')
    expect(cfg.LOGIN_PANEL_ART).toBe('type')
    expect(cfg.APP_LOGO_URL).toBe('https://cdn.example.com/mark.svg')
    expect(cfg.APP_FAVICON_URL).toBe('/brand/favicon.svg')
  })

  it('accepts no panel at all as the panel art', () => {
    expect(loadConfig({ ...base, LOGIN_PANEL_ART: 'none' }).LOGIN_PANEL_ART).toBe('none')
  })

  it('rejects panel art it does not draw and a mark the page could not load safely', () => {
    expect(() => loadConfig({ ...base, LOGIN_PANEL_ART: 'photo' })).toThrow(/LOGIN_PANEL_ART/)
    expect(() => loadConfig({ ...base, APP_TAGLINE: 'two\nlines' })).toThrow(/APP_TAGLINE/)
    for (const url of [
      'http://cdn.example.com/mark.svg',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      '//evil.example.com/mark.svg',
      'mark.svg',
    ]) {
      expect(() => loadConfig({ ...base, APP_LOGO_URL: url })).toThrow(/APP_LOGO_URL/)
      expect(() => loadConfig({ ...base, APP_FAVICON_URL: url })).toThrow(/APP_FAVICON_URL/)
    }
  })

  it('memoises per env object identity', () => {
    const env = { ...base }
    const first = loadConfig(env)
    expect(loadConfig(env)).toBe(first)
    expect(loadConfig({ ...base })).not.toBe(first)
  })

  it('derives OAuth redirect URIs from APP_URL', () => {
    const cfg = loadConfig({ ...base, APP_URL: 'https://app.example.com' })
    expect(oauthRedirectUri(cfg, 'google')).toBe('https://app.example.com/auth/google/callback')
  })

  it('OIDC: off unless issuer + client id; defaults for label and scopes', () => {
    const off = loadConfig({ ...base, OIDC_ISSUER: '', OIDC_CLIENT_ID: '' })
    expect(hasOidc(off)).toBe(false)
    expect(off.OIDC_LABEL).toBe('Single sign-on')
    expect(off.OIDC_SCOPES).toBe('openid email profile')
    expect(off.AUTH_OIDC_ONLY).toBe(false)
    expect(off.OIDC_TRUST_EMAIL).toBe(false)
    expect(loadConfig({ ...base, OIDC_TRUST_EMAIL: 'true' }).OIDC_TRUST_EMAIL).toBe(true)
    expect(hasOidc(loadConfig({ ...base, OIDC_ISSUER: 'https://idp.test' }))).toBe(false)
    const on = loadConfig({ ...base, OIDC_ISSUER: 'https://idp.test', OIDC_CLIENT_ID: 'app' })
    expect(hasOidc(on)).toBe(true)
    expect(isOidcOnly(on)).toBe(false)
    expect(configuredOAuthProviders(on)).toEqual(['oidc'])
    expect(oauthRedirectUri(on, 'oidc')).toBe('http://localhost:3001/auth/oidc/callback')
    expect(() => loadConfig({ ...base, OIDC_ISSUER: 'not a url' })).toThrow(/OIDC_ISSUER/)
  })

  it('AUTH_OIDC_ONLY=true without an issuer and client id is a config error', () => {
    expect(() => loadConfig({ ...base, AUTH_OIDC_ONLY: 'true' })).toThrow(/AUTH_OIDC_ONLY/)
    expect(() =>
      loadConfig({ ...base, AUTH_OIDC_ONLY: 'true', OIDC_ISSUER: 'https://idp.test' })
    ).toThrow(ConfigError)
    const cfg = loadConfig({
      ...base,
      AUTH_OIDC_ONLY: 'true',
      OIDC_ISSUER: 'https://idp.test',
      OIDC_CLIENT_ID: 'app',
    })
    expect(isOidcOnly(cfg)).toBe(true)
  })

  it('TENANT_CREATION defaults to self_service and rejects an unknown value', () => {
    expect(loadConfig(base).TENANT_CREATION).toBe('self_service')
    expect(loadConfig({ ...base, TENANT_CREATION: ' ' }).TENANT_CREATION).toBe('self_service')
    expect(loadConfig({ ...base, TENANT_CREATION: 'admin_only' }).TENANT_CREATION).toBe(
      'admin_only'
    )
    expect(() => loadConfig({ ...base, TENANT_CREATION: 'nobody' })).toThrow(/TENANT_CREATION/)
  })

  it('TENANT_CREATION=admin_only refuses SIGNUP_MODE=open in multi mode', () => {
    const closed = { ...base, TENANT_CREATION: 'admin_only' }
    expect(() => loadConfig({ ...closed, SIGNUP_MODE: 'open', TENANCY_MODE: 'multi' })).toThrow(
      /TENANT_CREATION=admin_only.*SIGNUP_MODE=open/
    )
    expect(loadConfig({ ...closed, SIGNUP_MODE: 'approval' }).SIGNUP_MODE).toBe('approval')
    expect(
      loadConfig({ ...closed, SIGNUP_MODE: 'open', TENANCY_MODE: 'single' }).TENANT_CREATION
    ).toBe('admin_only')
  })

  it('OIDC_MANAGED_TENANCY needs an issuer, a client id and multi-tenancy', () => {
    const issuer = { OIDC_ISSUER: 'https://idp.test', OIDC_CLIENT_ID: 'app' }
    expect(loadConfig({ ...base, OIDC_MANAGED_TENANCY: '' }).OIDC_MANAGED_TENANCY).toBe(false)
    expect(() => loadConfig({ ...base, OIDC_MANAGED_TENANCY: 'true' })).toThrow(
      /OIDC_MANAGED_TENANCY/
    )
    expect(() =>
      loadConfig({ ...base, OIDC_MANAGED_TENANCY: 'true', OIDC_ISSUER: 'https://idp.test' })
    ).toThrow(ConfigError)
    expect(() =>
      loadConfig({ ...base, ...issuer, OIDC_MANAGED_TENANCY: 'true', TENANCY_MODE: 'single' })
    ).toThrow(/TENANCY_MODE=multi/)
    expect(isIdpManaged(loadConfig({ ...base, ...issuer, OIDC_MANAGED_TENANCY: 'true' }))).toBe(
      true
    )
    expect(isIdpManaged(loadConfig({ ...base, ...issuer }))).toBe(false)
  })

  it('OIDC_ROLE_MAP parses issuerRole:admin|member pairs and refuses anything else', () => {
    expect(loadConfig(base).OIDC_ROLE_MAP).toEqual({ admin: 'admin', member: 'member' })
    expect(
      loadConfig({ ...base, OIDC_ROLE_MAP: ' org_admin:admin , org_member:member ' }).OIDC_ROLE_MAP
    ).toEqual({ org_admin: 'admin', org_member: 'member' })
    expect(() => loadConfig({ ...base, OIDC_ROLE_MAP: 'boss:owner' })).toThrow(/OIDC_ROLE_MAP/)
    expect(() => loadConfig({ ...base, OIDC_ROLE_MAP: 'nocolon' })).toThrow(/OIDC_ROLE_MAP/)
  })

  it('OIDC_SESSION_MAX_AGE_DAYS is 1 to 30 days, 7 by default', () => {
    expect(loadConfig(base).OIDC_SESSION_MAX_AGE_DAYS).toBe(7)
    expect(loadConfig({ ...base, OIDC_SESSION_MAX_AGE_DAYS: '30' }).OIDC_SESSION_MAX_AGE_DAYS).toBe(
      30
    )
    expect(() => loadConfig({ ...base, OIDC_SESSION_MAX_AGE_DAYS: '31' })).toThrow(
      /OIDC_SESSION_MAX_AGE_DAYS/
    )
  })

  it('IDENTITY_WEBHOOK_SECRET must be a Standard Webhooks secret', () => {
    const secret = `whsec_${Buffer.alloc(32, 7).toString('base64')}`
    expect(loadConfig({ ...base, IDENTITY_WEBHOOK_SECRET: secret }).IDENTITY_WEBHOOK_SECRET).toBe(
      secret
    )
    expect(() => loadConfig({ ...base, IDENTITY_WEBHOOK_SECRET: 'hunter2' })).toThrow(
      /IDENTITY_WEBHOOK_SECRET/
    )
  })
})
