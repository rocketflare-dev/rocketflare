/**
 * `packages/kit-tools/src/repository/kit-repository.mjs`: the one kit/app switch and the severity
 * a check takes on each side of it. On values and throwaway checkouts, never on whichever checkout
 * runs this: a renamed copy answers `false`, and is right to.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CHECK_KINDS,
  type CheckKind,
  checkSeverity,
  isKitRepository,
} from '../../src/repository/kit-repository.mjs'

const KIT = { kit: { name: 'k', repo: 'r', version: '1.0.0' }, app: null }
const APP = { ...KIT, app: { slug: 'acme', display: 'Acme', domain: 'acme.io' } }

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A throwaway checkout whose `.rocketflare.json` holds `text` (none when null). */
function checkout(text: string | null): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kit-repository-'))
  dirs.push(dir)
  if (text !== null) writeFileSync(path.join(dir, '.rocketflare.json'), text)
  return dir
}

describe('isKitRepository', () => {
  it('answers from a manifest: `app: null` is the kit, an `app` block is a copy', () => {
    expect(isKitRepository(KIT)).toBe(true)
    expect(isKitRepository(APP)).toBe(false)
  })

  it('never reads an unknown state as the kit', () => {
    expect(isKitRepository(null)).toBe(false)
    expect(isKitRepository(undefined)).toBe(false)
  })

  it('reads the manifest from a checkout root', () => {
    expect(isKitRepository(checkout(JSON.stringify(KIT)))).toBe(true)
    expect(isKitRepository(checkout(JSON.stringify(APP)))).toBe(false)
    expect(isKitRepository(checkout(null))).toBe(false)
    expect(isKitRepository(checkout('{ not json'))).toBe(false)
    expect(isKitRepository(checkout('null'))).toBe(false)
  })
})

describe('checkSeverity', () => {
  it('fails harm and real limits everywhere', () => {
    for (const where of [KIT, APP, null]) {
      expect(checkSeverity('harm', where)).toBe('fail')
      expect(checkSeverity('limit', where)).toBe('fail')
    }
  })

  it('fails a kit choice in the kit and warns in an app (or where it cannot tell)', () => {
    expect(checkSeverity('kit-choice', KIT)).toBe('fail')
    expect(checkSeverity('kit-choice', APP)).toBe('warn')
    expect(checkSeverity('kit-choice', null)).toBe('warn')
    expect(checkSeverity('kit-choice', checkout(JSON.stringify(KIT)))).toBe('fail')
    expect(checkSeverity('kit-choice', checkout(JSON.stringify(APP)))).toBe('warn')
  })

  it('refuses a kind it does not know, so a typo cannot pass as a warning', () => {
    expect(CHECK_KINDS).toEqual(['harm', 'limit', 'kit-choice'])
    expect(() => checkSeverity('opinion' as CheckKind, KIT)).toThrow(/unknown kind/)
  })
})
