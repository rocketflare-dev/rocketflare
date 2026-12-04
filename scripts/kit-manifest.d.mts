/** Types for `scripts/kit-manifest.mjs`: the kit repository writes its release manifest. */
export function releaseManifestState(root?: string): {
  next: string
  current: string | null
  fresh: boolean
}
export function writeReleaseManifest(root?: string): { written: boolean }
