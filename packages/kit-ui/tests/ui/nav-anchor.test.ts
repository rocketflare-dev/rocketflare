/**
 * A unit's nav group placed after a core ITEM (`after: '<kit nav id>'`), not only before a
 * labelled core group: a domain sits right after Home, inside the unlabelled top group that has no
 * label to name. The item is matched by its path, so an app's relabelled item anchors too. An
 * anchor the app's nav does not hold falls back to `before` / "Organisation", as a group with no
 * `after` lands today.
 */
import { CubeIcon } from '@heroicons/react/24/outline'
import { describe, expect, it } from 'vitest'
import { KIT_NAV } from '../../src/navigation/kit-nav'
import { composeNav, type NavConfig, type NavGroup } from '../../src/navigation/nav-config'

const item = (to: string) => ({ to, label: to, icon: CubeIcon })
const groupsOf = (config: NavConfig) => config.filter((n): n is NavGroup => 'items' in n)
const paths = (config: NavConfig) => groupsOf(config).map(g => [g.label, g.items.map(i => i.to)])

const core: NavConfig = [
  { items: [KIT_NAV.home, { ...KIT_NAV.chat, label: 'Ask' }, KIT_NAV.agents, KIT_NAV.search] },
  { label: 'Organisation', items: [KIT_NAV.settings, KIT_NAV.activity] },
  { label: 'Platform', items: [KIT_NAV.admin] },
]

describe('composeNav: a group anchored after a core item', () => {
  it('puts an unlabelled group right after Home, in the top group, in declared order', () => {
    const out = composeNav(core, [
      { after: 'home', items: [item('/accounts')] },
      { after: 'home', items: [item('/contractors')] },
      { items: [item('/notes')] },
    ])
    expect(paths(out)).toEqual([
      // A group with no anchor lands as today: above "Organisation", joining the top group.
      [undefined, ['/', '/accounts', '/contractors', '/chat', '/agents', '/search', '/notes']],
      ['Organisation', ['/settings', '/activity']],
      ['Platform', ['/admin']],
    ])
  })

  it('anchors on a relabelled item by its path', () => {
    const out = composeNav(core, [{ after: 'chat', items: [item('/accounts')] }])
    expect(groupsOf(out)[0]?.items.map(i => i.to)).toEqual([
      '/',
      '/chat',
      '/accounts',
      '/agents',
      '/search',
    ])
  })

  it('splits the top group around a labelled group, which keeps its own heading', () => {
    const out = composeNav(core, [{ after: 'home', label: 'Accounts', items: [item('/accounts')] }])
    expect(paths(out).slice(0, 3)).toEqual([
      [undefined, ['/']],
      ['Accounts', ['/accounts']],
      [undefined, ['/chat', '/agents', '/search']],
    ])
  })

  it('falls back as today when the app’s nav does not hold the anchor', () => {
    const noKnowledge = composeNav(core, [
      { after: 'knowledge', label: 'Accounts', items: [item('/accounts')] },
    ])
    const plain = composeNav(core, [{ label: 'Accounts', items: [item('/accounts')] }])
    expect(noKnowledge).toEqual(plain)
    expect(paths(noKnowledge)[1]).toEqual(['Accounts', ['/accounts']])

    const unknown = composeNav(core, [
      { after: 'nowhere' as 'home', before: 'Platform', items: [item('/accounts')] },
    ])
    expect(paths(unknown).map(([label]) => label)).toEqual([
      undefined,
      'Organisation',
      undefined,
      'Platform',
    ])
  })
})
