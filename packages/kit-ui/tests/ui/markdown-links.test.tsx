/**
 * A link in model output: one to a page of this app (`/sales/deals/1`, or this origin's full URL)
 * navigates in the app, in the same tab, through the router; anything else opens in a new tab with
 * `rel="noopener noreferrer"`. A `javascript:` or `data:` address is never a link, a
 * protocol-relative or backslashed path is never taken for the app's own, and a server path
 * (`/api`, `/auth`…) is never handed to the router, which has no page for it.
 */
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { appPathOf, isAppPath, Markdown } from '../../src/components/chat/Markdown'

function Where() {
  const { pathname, search, hash } = useLocation()
  return <output aria-label="where">{`${pathname}${search}${hash}`}</output>
}

function renderMarkdown(content: string) {
  return renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <>
            <Markdown content={content} />
            <Where />
          </>
        }
      />
    </Routes>,
    { route: '/chat/c1' }
  )
}

describe('appPathOf', () => {
  const origin = 'https://app.example'
  it.each([
    ['/sales/deals/1', '/sales/deals/1'],
    ['/search?q=a#top', '/search?q=a#top'],
    ['https://app.example/sales/deals/1?tab=x#n', '/sales/deals/1?tab=x#n'],
    ['HTTPS://APP.EXAMPLE/sales', '/sales'],
  ])('takes %s as the app path %s', (href, path) => {
    expect(appPathOf(href, origin)).toBe(path)
  })

  it.each([
    undefined,
    '',
    '//evil.example/x',
    '/\\evil.example',
    '/\t/evil.example',
    'https://evil.example/sales',
    'https://app.example.evil.example/sales',
    'http://app.example/sales',
    'https://app.example:8443/sales',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'mailto:a@b.example',
    'deals/1',
    '/api/files/1',
    '/auth/logout',
    '/ws',
    '/mcp',
    '/oauth/authorize?x=1',
    '/.well-known/openid-configuration',
    'https://app.example/api/files/1',
  ])('refuses %s', href => {
    expect(appPathOf(href, origin)).toBeNull()
  })

  it('isAppPath answers for this page’s origin', () => {
    expect(isAppPath('/sales/opportunities/abc')).toBe(true)
    expect(isAppPath(`${window.location.origin}/sales`)).toBe(true)
    expect(isAppPath('//evil.example/x')).toBe(false)
    expect(isAppPath('/\\evil.example')).toBe(false)
    expect(isAppPath('https://example.com')).toBe(false)
    expect(isAppPath(undefined)).toBe(false)
  })
})

describe('Markdown links', () => {
  it('navigates in the app, in the same tab, for a link to an app path', () => {
    renderMarkdown('Opened [the deal](/sales/deals/1?tab=notes).')
    const link = screen.getByRole('link', { name: 'the deal' })
    expect(link).toHaveAttribute('href', '/sales/deals/1?tab=notes')
    expect(link).not.toHaveAttribute('target')
    fireEvent.click(link)
    expect(screen.getByRole('status', { name: 'where' })).toHaveTextContent(
      '/sales/deals/1?tab=notes'
    )
  })

  it('navigates in the app for this origin’s full URL', () => {
    renderMarkdown(`See [it](${window.location.origin}/sales/deals/2).`)
    const link = screen.getByRole('link', { name: 'it' })
    expect(link).toHaveAttribute('href', '/sales/deals/2')
    expect(link).not.toHaveAttribute('target')
    fireEvent.click(link)
    expect(screen.getByRole('status', { name: 'where' })).toHaveTextContent('/sales/deals/2')
  })

  it.each(['https://evil.example/sales', '//evil.example/sales', '/api/files/1', '/auth/logout'])(
    'opens %s in a new tab, with noopener, and never navigates the app',
    href => {
      renderMarkdown(`Go [there](${href}).`)
      const link = screen.getByRole('link', { name: 'there' })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.getByRole('status', { name: 'where' })).toHaveTextContent('/chat/c1')
    }
  )

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'vbscript:msgbox(1)',
  ])('renders %s with no address the browser could run', href => {
    const { container } = renderMarkdown(`Click [here](${href}).`)
    for (const a of container.querySelectorAll('a')) {
      const value = a.getAttribute('href') ?? ''
      expect(value).not.toMatch(/^\s*(javascript|data|vbscript):/i)
    }
    expect(container).toHaveTextContent('here')
  })

  it.each(['</\\evil.example>', '</%5C%5Cevil.example>', '<//evil.example>'])(
    'never hands the router a path a browser reads as another host (%s)',
    target => {
      const { container } = renderMarkdown(`Go [there](${target}).`)
      const link = container.querySelector('a')
      expect(link).not.toBeNull()
      const href = link?.getAttribute('href') ?? ''
      // Whatever the parser made of it, the browser resolves it on this origin or opens a new tab.
      if (link?.getAttribute('target') !== '_blank') {
        expect(new URL(href, window.location.href).origin).toBe(window.location.origin)
        expect(href).not.toMatch(/^[/\\]{2}/)
      } else expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
  )
})
