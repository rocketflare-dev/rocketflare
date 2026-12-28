---
breaking: false
migrations: []
areas: [api, security]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A person whose role has `confinedTo` can again finish an upload on a route of the app's own inside those prefixes, which has answered 403 `role_confined` and deleted the file since 1.17.0.

- Affected: an app with a `confinedTo` role and its own upload routes over the kit's `createUpload` and `confirmUpload` (`@rocketflare/kit-core/files/uploads`). No other app behaves differently
- `confirmUpload` now asks whether the role may use the path of the request it is serving. Before, it refused a confined role on every path
- The role reaches nothing new. `/api/uploads` and every path outside its `confinedTo` still answer 403, and a role with no path of its own (`external`, or one the app no longer declares) is still refused everywhere
- A file refused this way was deleted, not kept: the person has to send it again

## How to apply

- If the app edited `confirmUpload` so that its confined role could confirm, drop that edit and take the kit's file. <!-- applies: edited packages/kit-core/src/files/uploads.ts -->

## Conflicts to expect

- `packages/kit-core/src/files/uploads.ts` → `confirmUpload` passes the request's path to `refuseConfinedRole` → take the kit's side where the app's edit did the same

## Verify

- In an app with a `confinedTo` role and its own upload route: signed in as that role, an upload on that route finishes, and `POST /api/uploads` answers 403 `role_confined`
