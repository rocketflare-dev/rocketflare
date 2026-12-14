/**
 * Hand-written types for `kit-lists.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/manifest-lib.test.ts` typechecks against this.
 */
import type { Manifest } from '../../upgrade/internal/upgrade-lib.d.mts'

export const KIT_LISTS_FILE: 'packages/kit-tools/kit.json'
export const KIT_LIST_KEYS: readonly ('retiredSurfaces' | 'guidance' | 'surfaces' | 'kitOnly' | 'core')[]

/** The kit's lists, each with its `$` note where it has one. */
export type KitLists = Partial<Manifest> & Record<string, unknown>

/** The list keys of `object`, with their `$` notes. */
export function pickKitLists(object: unknown): KitLists
/** True when the tree at `root` keeps its lists in `kit.json` (1.6.0 and later). */
export function hasKitListsFile(root: string): boolean
/** `kit.json`'s lists, or an older tree's from its `.rocketflare.json`; `{}` when neither exists. */
export function readKitLists(root: string): KitLists
/** The app's manifest with the kit's lists folded in (an app surface with a kit id wins). */
export function mergeKitLists(manifest: Manifest, lists: KitLists | null): Manifest
export function mergeKitLists(manifest: null, lists: KitLists | null): null
/** `.rocketflare.json` with the kit's lists folded in, no sidecar; null without the file. */
export function readTreeManifest(root: string): Manifest | null
