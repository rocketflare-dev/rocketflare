/** Hand-written types for `release-tree.mjs` (the workspace has no `allowJs`). */
import type { Mirror } from '../repository/git-lib.mjs'
import type { ReleaseManifest } from './release-manifest.mjs'

export type EntryKind = 'file' | 'exec' | 'symlink'

export const UPGRADE_DIR: string
export const KIT_MIRROR: string
export const FIRST_UPGRADABLE: string
export function workDirOf(root: string, version: string): string
export function treeDirOf(root: string, version: string): string
export function fetchedPath(version: string, rel: string): string
export function repoMirrorOf(repo: string): string
export function recutTreeDirOf(root: string, version: string, commit: string): string
export function releaseVersions(tags: string[]): string[]
export function openKitMirror(
  root: string,
  repo: string,
  options?: { fetch?: boolean; quiet?: boolean; warn?: (line: string) => void; dir?: string }
): Mirror
export function mirrorVersions(m: Mirror): string[]
export function tagCommit(m: Mirror, version: string): string | null
export function listTree(
  gitDir: string,
  ref: string,
  options?: { prefix?: string }
): { entries: { path: string; kind: EntryKind; oid: string }[] } | { problems: string[] }
export function prefetchReleases(gitDir: string, refs: string[]): void
export function extractTree(
  gitDir: string,
  ref: string,
  dest: string,
  options?: { fetch?: boolean; prefix?: string; into?: string }
): { commit: string; files: string[]; modes: Record<string, EntryKind> } | { problems: string[] }
export function verifyReleaseTree(
  dir: string,
  files: string[],
  options?: {
    version?: string | null
    read?: () => { manifest: any; text: string } | { error: string; message: string }
    label?: string
    ignore?: (rel: string) => boolean
  }
): { manifest: ReleaseManifest | null; text: string | null; problems: string[] }
export function manifestHash(text: string): string
export function upgradeDirIgnored(root: string): boolean
