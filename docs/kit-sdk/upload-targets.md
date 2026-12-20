# `@rocketflare/kit-sdk/upload-targets`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/upload-targets.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A plugin's (or a domain's) declared upload target, adapted to the kit's own `UploadTarget` (`@rocketflare/kit-core/files/upload-targets`).

**Functions:** [`adaptPluginUploadTarget`](#adaptpluginuploadtarget)

## adaptPluginUploadTarget

function.

A plugin's declaration, adapted.

```ts
function adaptPluginUploadTarget( pluginId: string, declared: PluginUploadTarget, rawBucket: RawUploadBucket ): UploadTarget
```
