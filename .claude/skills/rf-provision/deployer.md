# External deployer protocol, v1

By default `deploy.yml` holds a Cloudflare API token and the database's owner credential. With the repository variable
`DEPLOYER_URL` set it holds neither: it hands the build to an **external deployer**, a service that owns them. A
Cloudflare token that can deploy a Worker can bind any resource in the account, so the deployer checks every binding
against what this app may use before anything goes live.

This page is the contract. Any service that implements it can deploy a kit app. The kit ships the client
(`packages/kit-tools/bin/deployer.mjs`) and no deployer.

## The flow

```
start → (approval) → build → upload → migrate → activate → finish (always)
```

**The build is checked before any credential exists.** `upload` answers the migration credentials only after it has
accepted the build, so a refused build cannot have touched the database, and a ticket that is not approved gets
nothing.

## Configuration on GitHub

| Name | Where | Meaning |
|---|---|---|
| `DEPLOYER_URL` | repository variable | the deployer's base URL. Unset: the default path |
| `DEPLOYER_AUDIENCE` | repository variable, optional | the OIDC audience to ask for. Default: the origin of `DEPLOYER_URL` |
| `BUNDLE_KEEP_DRAFTS` | repository variable, optional | how many draft releases to keep, default 5; `0` keeps all ("Build once") |
| `WAIT_SECONDS` | step env, optional | how long `start` waits for approval, default 300 |

The GitHub Environments `staging` and `production` must exist, because they set the token's `environment` claim. They
need no secrets. `deploy.yml` already asks for the permissions it needs.

## Authentication

Each request carries `Authorization: Bearer <token>`, a **GitHub Actions OIDC token** minted for that call. Verify it
against `https://token.actions.githubusercontent.com/.well-known/jwks`, and check at least:

| Claim | Check |
|---|---|
| `iss` | `https://token.actions.githubusercontent.com` |
| `aud` | the audience this deployer answers to |
| `repository_id` (stable across renames), or `repository` | a repository registered as this app |
| `environment` | `staging` or `production`: the ticket deploys only that one |
| `job_workflow_ref` | starts with `<owner>/<repo>/.github/workflows/deploy.yml@`. **Without this check any workflow that can target the environment may deploy** |
| `ref` | the default branch, or `refs/tags/*` |
| `run_id`, `run_attempt` | recorded at `start`. Every later call on the ticket must come from the same run and environment, or one run could use another's approval |

Answer **401** for a missing, invalid or wrong-audience token, and **403** for a valid one you do not accept. Who
approves, and when, is the deployer's decision.

## Endpoints

Bodies are JSON. A non-2xx answer is `{ "error": "<reason a person can read>", … }`: the client prints `error` and
fails the step.

### `POST /deploy/start`

Request: `{ "protocol": 1 }`. Answer **200**: `{ "id": "<ticket id>", "status": "pending" | "approved" | "rejected" }`.
An unsupported `protocol`: **400** `{ "error": …, "supported": [1] }`.

### `GET /deploy/:id`

Answer **200**: `{ "id", "status" }`. The client polls every 10 s until `approved`, `rejected` or `WAIT_SECONDS`. It
retries a 5xx; any other non-2xx fails the step.

### `POST /deploy/:id/upload`

Only on an `approved` ticket, otherwise **409**. Request:

```json
{
  "protocol": 1,
  "version": "1.4.0",
  "main": "worker.js",
  "toml": "<the wrangler config, verbatim>",
  "modules": { "worker.js": "<base64>", "chunks/lib.js": "<base64>", "abc123.wasm": "<base64>" },
  "assets": { "/index.html": "<base64>", "/assets/app-3f2a.js": "<base64>" },
  "digest": "<sha256 hex>",
  "source": "build"
}
```

| Field | Meaning |
|---|---|
| `toml` | `apps/web/wrangler.staging.toml` or `apps/web/wrangler.toml`. **Parse it, and refuse** (403, `{ "error", "refused": ["kv_namespaces X=…"] }`) **a `name` that is not this app's Worker, and any binding not registered for this app and environment** |
| `modules` | the built Worker's files by relative path, without `*.map` and `README.md`. `.js` and `.mjs` are ES modules, `.cjs` CommonJS, `.wasm` compiled Wasm, `.bin` data, `.txt`, `.html` and `.sql` text |
| `main` | the entry module |
| `assets` | the built UI's files by `/`-rooted path, without `.assetsignore`; `{}` when the toml has no `[assets]` |
| `version` | set it as the Worker's `RELEASE_VERSION` var. The toml's `[vars]` apply as written |
| `digest` | optional; the kit's client sends it. The artifact digest of `modules` and `assets` ("Build once"). Recompute it and refuse a mismatch. It checks the transfer and proves nothing about the sender |
| `source` | optional; the kit's client sends it. `bundle` when the job deploys the bytes staging built, `build` when it built them. You may refuse (409) a `bundle` whose `digest` differs from what staging uploaded for that version |

- **The Worker's secrets are the deployer's to manage, and must survive the deploy** (Cloudflare:
  `keep_bindings: ["secret_text"]`)
- Accept a body of at least 50 MB: base64 adds a third. Cloudflare's own limits still apply (Worker size, 25 MiB for an
  asset file)

Store the build as an **undeployed version** (Cloudflare: the Workers Versions API), and only then issue the
credentials. Answer **200**: `{ "id", "status": "uploaded", "migratorUrl": "postgresql://…" }`. The client masks
`migratorUrl` in the log.

**`migratorUrl`** is the connection string `pnpm db:migrate:ci` runs with. Its user must be able to:

- own the schema: create and alter every table
- `CREATE ROLE rocketflare_app` and `ALTER ROLE` it (`CREATEROLE`)
- `ALTER DEFAULT PRIVILEGES FOR ROLE <its own name>`: the tables must be created by this same user

In practice that is the database's owner role. Give the direct host where you can; the client strips a Neon `-pooler`
itself. **It must be short-lived**: revoke it at `activate` or `finish`, whichever comes first, and never store it.

### `POST /deploy/:id/activate`

Only on an `uploaded` ticket. Make the version live (Cloudflare: a deployment at 100%) and revoke `migratorUrl`. Answer
**200**: `{ "id", "status": "active" }`.

### `POST /deploy/:id/finish`

Always called last, after success, failure, rejection or a timeout, unless `start` never opened a ticket.
**Idempotent**: revoke `migratorUrl` if it is live, close the ticket, and answer **200** `{ "id", "status" }` however
often it is called. A ticket finished before `activate` never goes live.

## Ticket statuses

| Status | Meaning | Next |
|---|---|---|
| `pending` | waiting for approval | `approved`, `rejected`, `finished` |
| `approved` | may upload | `uploaded`, `failed`, `finished` |
| `rejected` | refused by a person or a policy | none |
| `uploaded` | the build is checked and stored, `migratorUrl` issued | `active`, `failed`, `finished` |
| `active` | live, credentials revoked | `finished` |
| `finished` | closed, credentials revoked | none |
| `failed` | a step could not complete; the previous version keeps serving | none |

## Build once

On a **tag**, staging builds and production deploys the same bytes. The endpoints do not change: only where `modules`
and `assets` come from does. The build is the same for both environments, because bindings and vars reach the deployer
in `toml`.

| Job | Does |
|---|---|
| `staging` | packs what it uploaded into `launch-bundle-<tag>.tgz` |
| `release-bundle` | checks the bundle and attaches it to a **draft** GitHub Release for the tag. Never fails the run: a failed attach is a warning, and production builds from the tag |
| `production` | downloads the published release's bundle, checks it and deploys it (`source: "bundle"`). With no bundle it builds from the tag (`source: "build"`) |

A draft starts nothing. Publishing it starts production. A prerelease would start production at once, so staging never
makes one.

**To promote, publish the existing draft; never create a second release.** A new one beside it deploys a fresh build
that staging never ran. By hand: `gh release edit X.Y.Z --draft=false`. From a service:

1. `GET /repos/{o}/{r}/releases/tags/{tag}` answers 200: already published, nothing to do. It answers 404 for a draft.
2. `GET …/releases?per_page=100` with a `contents: write` token, which sees drafts. Take the draft whose `tag_name` is
   the tag, the one carrying `launch-bundle-<tag>.tgz` first, and `PATCH …/releases/{id}` with
   `{ "draft": false, "name", "body" }`. Never send `tag_name`.
3. No draft: `POST …/releases`, and production builds from the tag.

**The bundle** is a deterministic tar:

```
manifest.json  { protocol: 1, tag, version, commit, treeSha, main, compatibility_date,
                 compatibility_flags, wranglerVersion, files: { "<path>": "<sha256>" }, bundleSha256 }
worker/<rel>   the files of `modules`
ui/<rel>       the files of `assets`
```

**The artifact digest**, `bundleSha256` here and `digest` in an upload, is the sha256 of the files' `sha256sum` lines
sorted by path in byte order. In an unpacked bundle:
`LC_ALL=C find worker ui -type f | LC_ALL=C sort | xargs sha256sum | sha256sum`.

**A bundle that fails its check fails the job; it never falls back to a build.** It is checked for the protocol, the
tag, commit and tree of the checkout, every hash, no extra or missing file, plain files only under `worker/` and `ui/`,
and the toml's `main` and compatibility settings.

**Old drafts are deleted** after each attach, all but the newest `BUNDLE_KEEP_DRAFTS`. Only a draft for an `X.Y.Z` tag
at or below the one deployed, whose one file is its own bundle, is ever deleted. Its tag stays, and can still be
promoted from a fresh build.

## Versioning

This is protocol 1, and the client sends `"protocol": 1` in `start` and `upload`. Either side may add optional fields,
and **each ignores a field it does not know**. A renamed field, a new required step or another way to authenticate is
protocol 2.

`packages/kit-tools/tests/config/deployer.test.ts` runs the client against a fake deployer: read it for a working
example of every answer.
