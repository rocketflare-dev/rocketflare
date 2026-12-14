/**
 * A plugin's login methods (the buttons it adds to the sign-in page): each starts under the
 * plugin's own `/api/hooks/<id>/` and declares error copy only for its own `<id>.<name>` codes; a
 * stray one is dropped at runtime and the rest are namespaced on the wire. Then every installed
 * plugin's, in every APP_ENV. No database.
 */

import { loadConfig } from '@kit-app/config'
import { serverPlugins } from '@kit-app/plugins/server'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { describe, expect, it } from 'vitest'
import {
  loginMethodIssue,
  type PluginLoginMethodDeclaration,
  pluginLoginMethods,
} from '../../src/identity/sign-in/internal/plugin-login-methods'

describe('login methods', () => {
  const method = (startPath: string, id = 'sso') => ({ id, label: 'SSO', startPath })

  it('start under the plugin’s own /api/hooks/<id>/ and nowhere else', () => {
    expect(loginMethodIssue('orders', method('/api/hooks/orders/sso/start'))).toBeNull()
    for (const bad of [
      '/auth/oidc',
      '/api/orders/sso',
      '/api/hooks/billing/sso',
      '/api/hooks/orders-x/sso',
      '/api/hooks/orders/',
      '/api/hooks/orders',
      '/api/hooks/orders/../billing/x',
      '/api/hooks/orders/sso?next=/x',
      'https://evil.example/api/hooks/orders/sso',
    ]) {
      expect(loginMethodIssue('orders', method(bad)), bad).not.toBeNull()
    }
    expect(loginMethodIssue('orders', method('/api/hooks/orders/sso', 'Bad Id'))).not.toBeNull()
  })

  it('declare error copy only for their own <id>.<name> codes', () => {
    const at = '/api/hooks/orders/sso'
    const withErrors = (errors: Record<string, string>) => ({ ...method(at), errors })
    expect(loginMethodIssue('orders', withErrors({ 'orders.not_ready': 'Not yet.' }))).toBeNull()
    for (const code of [
      'not_ready',
      'sso_required',
      'billing.not_ready',
      'orders-x.not_ready',
      'orders.',
      'orders.Not-Ready',
      'orders.a.b',
    ]) {
      expect(loginMethodIssue('orders', withErrors({ [code]: 'x' })), code).not.toBeNull()
    }
    expect(loginMethodIssue('orders', withErrors({ 'orders.x': '' }))).not.toBeNull()
    expect(loginMethodIssue('orders', withErrors({ 'orders.x': 'y'.repeat(301) }))).not.toBeNull()
  })

  it('are dropped at runtime when stray, and namespaced on the wire', () => {
    const cfg = loadConfig(createTestEnv())
    const fixture = [
      {
        shared: { id: 'orders' },
        loginMethods: (): PluginLoginMethodDeclaration[] => [
          { ...method('/api/hooks/orders/sso'), errors: { 'orders.not_ready': 'Not yet.' } },
          method('/auth/oidc', 'stray'),
          { ...method('/api/hooks/orders/x', 'kit-copy'), errors: { sso_required: 'Reworded.' } },
        ],
      },
      {
        shared: { id: 'broken' },
        loginMethods: () => {
          throw new Error('boom')
        },
      },
    ]
    expect(pluginLoginMethods(fixture, cfg)).toEqual([
      {
        id: 'orders:sso',
        label: 'SSO',
        startPath: '/api/hooks/orders/sso',
        errors: { 'orders.not_ready': 'Not yet.' },
      },
    ])
  })

  it('every installed plugin’s, in every APP_ENV, start under its own hooks prefix', () => {
    const issues = (['development', 'staging', 'production'] as const).flatMap(APP_ENV => {
      const cfg = loadConfig(createTestEnv({ APP_ENV }))
      return serverPlugins.flatMap(p =>
        (p.loginMethods?.(cfg) ?? []).map(m => loginMethodIssue(p.shared.id, m)).filter(Boolean)
      )
    })
    expect(issues).toEqual([])
  })
})
