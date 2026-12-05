/**
 * The kit's email layout through kit-sdk (`@rocketflare/kit-sdk/email`): a unit's own message is
 * drawn in the same shell as the kit's (the app's name above, "Sent by …" below), with the same
 * button, and every value it is handed is escaped where the layout writes it.
 */

import { emailButton, emailShell, escapeHtml } from '@rocketflare/kit-sdk/email'
import { describe, expect, it } from 'vitest'
import { magicLinkEmail } from '../../src/email/outbound'

const config = { APP_NAME: 'Acme & Co' }

describe('the email layout a unit uses', () => {
  it("is the kit's own: a unit's message and the sign-in email share the shell around the body", () => {
    const kit = magicLinkEmail(
      { ...config, APP_URL: 'https://app.example' } as never,
      'a@example.com',
      'https://app.example/auth/verify?token=t'
    )
    const unit = emailShell(config, kit.subject, '§BODY§')
    const [head, foot] = unit.split('§BODY§') as [string, string]
    expect(kit.html.startsWith(head)).toBe(true)
    expect(kit.html.endsWith(foot)).toBe(true)
    expect(head).toContain('Acme &amp; Co')
    expect(foot).toContain('Sent by Acme &amp; Co')
  })

  it("draws the kit's button, the link written out under it", () => {
    const kit = magicLinkEmail(
      { ...config, APP_URL: 'https://app.example' } as never,
      'a@example.com',
      'https://app.example/v?a=1&b=2'
    )
    const button = emailButton('https://app.example/v?a=1&b=2', 'Sign in to Acme & Co')
    expect(kit.html).toContain(button)
    expect(button).toContain('href="https://app.example/v?a=1&amp;b=2"')
    expect(button).toContain('Or paste this link into your browser')
  })

  it('escapes the title, the label and the url; the body is the caller’s, escaped with escapeHtml', () => {
    const html = emailShell(config, '<b>"Hi"</b>', `<p>${escapeHtml('<script>&')}</p>`)
    expect(html).toContain('<title>&lt;b&gt;&quot;Hi&quot;&lt;/b&gt;</title>')
    expect(html).toContain('<p>&lt;script&gt;&amp;</p>')
    expect(emailButton('https://x/"><script>', '<i>')).not.toMatch(/<script>|<i>/)
  })
})
