---
breaking: true
migrations: []
areas: [api, ui, cli, plugins, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: breaking
    member: uploadPaths
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: breaking
    member: uploadLimits
  - row: kit-sdk/./plugin-types#DomainServerSlots
    change: compatible
  - row: kit-core/./http/middleware/body-limit#ApiBodyLimitOptions
    change: breaking
    member: pluginUploadPaths
  - row: kit-core/./http/middleware/body-limit#ApiBodyLimitOptions
    change: breaking
    member: uploadLimits
  - row: kit-core/./http/middleware/body-limit#UploadLimit
    change: removed
  - row: kit-core/./http/middleware/body-limit#pluginUploadLimits
    change: removed
  - row: kit-core/./http/middleware/body-limit#MULTIPART_OVERHEAD_BYTES
    change: removed
  - row: kit-testkit/./fixtures/plugins#uploadPathIssues
    change: removed
  - row: kit-testkit/./fixtures/plugins#uploadLimitIssues
    change: removed
  - row: kit-cli/./plugins/api#ApiClient
    change: breaking
    member: postForm
  - row: kit-ui/./api/api-client#api
    change: breaking
    member: postForm
  - row: kit-ui/./api/api-client#api
    change: breaking
    member: upload
  - row: kit-sdk/./ui-kit#api
    change: breaking
    member: postForm
  - row: kit-sdk/./ui-kit#api
    change: breaking
    member: upload
---

## What changed

The deprecated multipart upload seam leaves in 1.0.0: a plugin's file is an upload target (`uploadTargets`), uploaded with `upload`, never a route taking the bytes.

- `ServerPlugin.uploadPaths` and `ServerPlugin.uploadLimits` are gone, and with them the body limit's `pluginUploadPaths` / `uploadLimits` options, `pluginUploadLimits`, `UploadLimit` and `MULTIPART_OVERHEAD_BYTES` (kit-core body-limit), and the fixtures `uploadPathIssues` / `uploadLimitIssues`. Every `/api` route but the Worker upload URL and a public mount's `bodyLimitBytes` keeps the 1 MB cap.
- The CLI client's `postForm(path, form)` is gone: use `upload(target, file, { fields, schema })`.
- The UI client's `api.postForm(url, formData)` and the `api.upload(url, formData)` overload are gone: use `api.upload(target, file, { fields, schema })`.
- `pnpm plugin check`'s `upload-body-cap` warning now accepts only `uploadTargets` or a public mount's `bodyLimitBytes`, and its `deprecated-member` rule no longer names the removed members.

## How to apply

- In `apps/web/src/api/index.ts`, drop `pluginUploadPaths` and `uploadLimits` from the `apiBodyLimit({ … })` call and `pluginUploadLimits` from its import.
- In `apps/web/tests/config/plugins.test.ts`, delete the two cases that call `uploadPathIssues` and `uploadLimitIssues`, and their imports.
- Move any route of the app's own that a plugin's `uploadPaths` or `uploadLimits` covered to an `uploadTargets` entry (`docs/CONCEPTS.md` §16), and its clients to `upload`.

## Conflicts to expect

None.

## Verify

- `grep -rn "uploadPaths\|uploadLimits\|postForm" apps packages/shared` finds nothing.
- `pnpm typecheck` passes.
- `pnpm gate` passes.
