# `@rocketflare/kit-testkit/fixtures/source-files`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/source-files.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The `.ts`/`.tsx` sources every source scanner reads, relative to `apps/web`.

**Functions:** [`sourceFiles`](#sourcefiles) · [`unscannedRoots`](#unscannedroots)

**Constants:** [`WEB_ROOT`](#web_root)

## sourceFiles

function.

`root` is `apps/web`; a test passes a fixture repository's.

```ts
function sourceFiles(root: string = WEB_ROOT): string[]
```

## unscannedRoots

function.

A scanner's floor.

```ts
function unscannedRoots(scanned: Iterable<string>, root: string = WEB_ROOT): string[]
```

## WEB_ROOT

const.

```ts
const WEB_ROOT = path.resolve(…)
```
