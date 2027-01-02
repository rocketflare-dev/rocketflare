import * as router from 'react-router'
import * as routerDom from 'react-router-dom'
import { describe, expect, it } from 'vitest'

// Installed plugins import `react-router-dom` until their 4.0.0; the kit imports `react-router`.
describe('react-router and react-router-dom', () => {
  it('resolve to one module instance', () => {
    expect(routerDom.Routes).toBe(router.Routes)
  })
})
