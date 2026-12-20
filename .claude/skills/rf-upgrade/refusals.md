# Every refusal of `pnpm kit:upgrade`, and its way out

Nothing was written. Exit 1 (2 is a usage error). **Never work around one by editing a record or
`release.json`.** A failure after the first write is not a refusal: SKILL.md step 3.

Contents: [Before the fetch](#before-the-fetch) · [The release](#the-release) · [The plan](#the-plan)

## Before the fetch

| It says | Do |
|---|---|
| `.rocketflare.json is missing or unreadable`, or `` `kit.version` is not a release `` | `git checkout -- .rocketflare.json` |
| its `format` is newer than this kit-tools reads, or not a whole number | a half-undone upgrade: restore `.rocketflare.json` and `packages/` from one commit; never edit the number |
| `this is the kit repository` | run it in an app |
| `this app is on 0.x` | it replants: SKILL.md step 1 |
| `.rocketflare.lock.json` cannot be read, or `held` names no release | restore it from git. With no recorded release: settle the file by hand, then delete its record from `held`, in a commit first |
| `not a git checkout` | upgrade inside the app's git checkout |
| `the git tree is not clean`, or it `changed while the upgrade was planning` | commit the work or set it aside, run again |
| `.upgrade/ is not ignored by git` | add it to `.gitignore`, commit, run again |
| `` `kit.repo` is not set `` | set it to the kit's repository, or pass `--repo <path|url>` |
| `cannot clone` / `cannot reach` | network or credentials: `git ls-remote <kit.repo>` |
| `.upgrade/kit.git points at <url>, not <kit.repo>` | `rm -rf .upgrade/kit.git`, run again |
| `no cached mirror … and --no-fetch was given` | run once without `--no-fetch` |

## The release

| It says | Do |
|---|---|
| `has no release tags` / `has no release X.Y.Z` | pick a release it names; check that `kit.repo` carries the tags |
| `X.Y.Z is older than this app's` | pick a later one |
| `release X.Y.Z's tag moved` | a release tag never moves: ask the kit's maintainers which commit is the release. Only if they meant it, delete the mirror it names and run again |
| `X.Y.Z was cut again` | if the maintainers mean it, `pnpm kit:upgrade --to X.Y.Z` |
| `does not hold the commit this app records`, `has neither the commit … nor the tag` | `--repo` a repository that holds it, or fix `kit.repo` |
| **`has paths that may not be written`**, **`does not match its own release.json`** | **stop and tell the person**: the download is not a sound release |
| `has no packages/kit-tools/bin/upgrade.mjs` | not a 1.x release: stop |
| `upgrader did not run: …` | fix the reason it gives (usually Node), run again |
| `this upgrader is release A's, and was handed release B` | unset `KIT_UPGRADE_ROOT` |

## The plan

| It says | Do |
|---|---|
| `held-base-missing` | `--repo` a clone that holds the named tag; or take the release's lines into the app's file, then delete its record from `held`, in a commit first. **Never delete the record without settling the file** |
| `release`: a manifest cannot be read | stop and tell the person |
| `plugin-clash` | the release uses an installed plugin's folder name: stop, tell the person and the kit. `pnpm plugin remove <id>` only if they choose to drop it |
| `case-rename` | stay on this release and tell the kit |
| `path`: a symlink, file or folder where the release writes | move or remove it in a commit of its own, run again |
| `path`: the folder is read-only | `chmod u+w <dir>`, run again |
| `ignored-path` | add a `!<path>` line for each to `.gitignore`, commit, run again |
| `the formatter is not installed` | `pnpm install`, run again |
