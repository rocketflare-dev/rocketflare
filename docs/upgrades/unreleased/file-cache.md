---
breaking: false
migrations: []
areas: [api, security, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A stored file is checked every time it is opened, so one a person lost access to no longer opens from their browser's cache.

- `GET /api/files/:id` answers `private, no-cache` with its `ETag` for every file but an avatar, which keeps
  `private, max-age=3600`. A file already seen is a 304, after the access check. It was `max-age=3600` for all: a file
  still opened for an hour after its record was closed, deleted or left.
- A download whose name is not ASCII carries it in `filename*`. Such a name used to fail the download.

## How to apply

- Change an app test that expects `max-age=3600` on a file that is no avatar.
  <!-- applies: grep apps/web/tests/** max-age=3600 -->

## Conflicts to expect

None.

## Verify

- `curl -sI -b <session cookie> <APP_URL>/api/files/<id>` on a document's original shows `cache-control: private, no-cache`.
