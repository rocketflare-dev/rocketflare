---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Upload confirm asks again what prepare asked: every target's permission, and for a knowledge document the group-share rule, as of the confirm.

- The core `uploads` and `avatars` targets ask `create File` at confirm (403); kit-ai's `documents` asks `create Document` and re-resolves the visibility prepare recorded (`resolveRequestedVisibility`: 403 `group_not_yours` for a group the person has left).
- A plugin's or domain's upload target (`adaptPluginUploadTarget`) has its declared `permission` asked again before its `confirm` runs.
- A refused confirm deletes the stored bytes and records nothing, as any failed confirm does.

## How to apply

- Take `packages/kit-core`, `packages/kit-ai` and `packages/kit-sdk` (the packages carry the change).
- A plugin target's own `confirm` that relies on anything else prepare checked (a row's state, a group) asks it again there.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai,kit-core,kit-sdk pnpm test api packages/kit-ai/tests/api/security/document-upload-confirm-rechecks-access.test.ts packages/kit-core/tests/api/security/upload-confirm-rechecks-permission.test.ts packages/kit-sdk/tests/api/security/plugin-upload-confirm-rechecks-permission.test.ts` passes.
- `pnpm gate` passes.
