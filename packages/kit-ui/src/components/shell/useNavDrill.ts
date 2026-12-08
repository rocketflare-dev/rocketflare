/**
 * The side nav's drilled level: the one the location decides (`drillPathFor`), unless the reader
 * peeked at another since the location last changed (the back control, a drill item with no page
 * of its own). The next location change, or reopening the mobile drawer, goes back to the
 * location's level. Focus moves to the back control when a click enters a level (never on page
 * load), and back to the item a back press left when it returns to the top.
 */
import { type RefObject, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import type { NavConfig } from '../../navigation/nav-config'
import { drillPathFor, type NavDrillStep, resolveDrillPath } from '../../navigation/nav-tree'

export interface NavDrill {
  /** The levels shown, outermost first; none at the top level. */
  steps: NavDrillStep[]
  /** The keys of the levels the location decides, to mark the items leading to them active. */
  derivedKeys: readonly string[]
  /** A click enters a level: by navigating (no key), or by peeking into the step `key` names. */
  enter: (key?: string) => void
  /** Show the level above, without navigating. */
  back: () => void
  backRef: RefObject<HTMLButtonElement | null>
  navRef: RefObject<HTMLElement | null>
}

type FocusAfter = { back: true } | { key: string } | null

export function useNavDrill(visible: NavConfig): NavDrill {
  const location = useLocation()
  const [peek, setPeek] = useState<{ at: string; keys: readonly string[] } | null>(null)
  const derived = drillPathFor(visible, location)
  const steps = peek && peek.at === location.key ? resolveDrillPath(visible, peek.keys) : derived
  const keys = steps.map(step => step.key)
  const focusAfter = useRef<FocusAfter>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const navRef = useRef<HTMLElement>(null)

  const level = keys.join('\u0001')
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the level shown changes
  useEffect(() => {
    const want = focusAfter.current
    focusAfter.current = null
    if (!want) return
    if ('back' in want) {
      backRef.current?.focus()
      return
    }
    for (const node of navRef.current?.querySelectorAll<HTMLElement>('[data-nav-key]') ?? []) {
      if (node.dataset.navKey === want.key) node.focus()
    }
  }, [level])

  // Reopening the mobile drawer shows the location's level, whatever was peeked at before.
  useEffect(() => {
    const toggle = document.getElementById('drawer-toggle') as HTMLInputElement | null
    if (!toggle) return
    const onChange = () => {
      if (toggle.checked) setPeek(null)
    }
    toggle.addEventListener('change', onChange)
    return () => toggle.removeEventListener('change', onChange)
  }, [])

  return {
    steps,
    derivedKeys: derived.map(step => step.key),
    enter: key => {
      focusAfter.current = { back: true }
      setPeek(key === undefined ? null : { at: location.key, keys: [...keys, key] })
    },
    back: () => {
      const left = keys.at(-1)
      focusAfter.current = keys.length > 1 || left === undefined ? { back: true } : { key: left }
      setPeek({ at: location.key, keys: keys.slice(0, -1) })
    },
    backRef,
    navRef,
  }
}
