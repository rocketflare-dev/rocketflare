#!/usr/bin/env bash
# Provision the Cloudflare resources one environment of this app needs. Idempotent: existing
# resources are detected by name and reused rather than duplicated. Prints the ids to paste into
# the matching wrangler toml, or patches them in itself with `--apply`.
#
#   DIRECT_DATABASE_URL='postgresql://…' pnpm web provision:cloudflare <staging|production> [app-name] [--apply]   # from the repo root
#   DIRECT_DATABASE_URL='postgresql://…' bash packages/kit-tools/bin/cf-provision.sh <staging|production> [--apply]
#
#   <staging|production>  which toml the ids belong to (wrangler.staging.toml / wrangler.toml)
#   [app-name]            worker base name; defaults to `name` in wrangler.toml
#   --apply               write the ids into the toml through packages/kit-tools/src/provision/patch-toml.ts
#                         (byte-preserving; a DIFFERENT existing id is refused unless --force)
#   --force               with --apply: overwrite a different existing id
#
# The orchestrator `pnpm provision cloudflare <env>` (packages/kit-tools/bin/provision.ts) calls this with --apply.
#
# Working directory: this file lives in apps/web/scripts inside the pnpm workspace. The package
# script runs it with apps/web as cwd, and the script ALSO `cd`s to apps/web itself (resolved from
# its own location), so every relative path below — `wrangler.toml`, `wrangler.staging.toml`,
# `pnpm exec wrangler` (the apps/web devDependency) — works whether it is invoked from the root,
# from apps/web, or by absolute path.
#
# Requires: pnpm, an authenticated wrangler session (`pnpm --filter ./apps/web exec wrangler login`
# from the root, or CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment), and — only
# under DATABASE_DRIVER=postgres — DIRECT_DATABASE_URL, the DIRECT (non `-pooler`) host of that
# environment's Postgres. Hyperdrive pools itself; see docs/DEPLOY.md → Database driver.
#
# DATABASE_DRIVER comes from the environment (`pnpm provision cloudflare <env> --driver …`
# passes it), else the toml's `[vars] DATABASE_DRIVER`, missing meaning postgres:
#   neon       no Hyperdrive — the Worker reads the DATABASE_URL secret (`pnpm provision secrets`);
#              with --apply the toml gets DATABASE_DRIVER = "neon" and loses any [[hyperdrive]] block
#   postgres   the Hyperdrive config below; with --apply the toml gets DATABASE_DRIVER = "postgres"
#              and the [[hyperdrive]] block (localConnectionString from .dev.vars DATABASE_URL)
#
# Creates a RESOURCE LIST, idempotently. The app’s own are the default list:
#   Hyperdrive config   <app>-<env>                 → [[hyperdrive]] id            (postgres only)
#   KV namespace        <APP>_RATE_LIMIT[_STAGING]  → [[kv_namespaces]] id         (patched / printed)
#   Queue               <app>-jobs[-staging]        → [[queues.*]] queue           (name-referenced)
#   Queue (dead letter) <app>-jobs-dlq[-staging]    → [[queues.consumers]] dead_letter_queue (no binding)
#   R2 bucket           <app>-files[-staging]       → [[r2_buckets]] bucket_name   (name-referenced)
# With `[vars] DATA_JURISDICTION` set (eu|us|fedramp), the KV namespaces and R2 buckets, a plugin's
# included, are created in that jurisdiction (`--jurisdiction`); an R2 bucket found only outside it
# is refused, never moved or shadowed by an empty one.
#
# PLUGIN_RESOURCES appends to that list: a JSON array of
# `{ "type": "kv"|"queue"|"r2", "name": "<already env-suffixed>", "binding": "APPROVALS_CACHE" }`,
# built by `pnpm provision cloudflare <env>` from each installed plugin’s `plugin.json` through
# packages/kit-tools/src/provision/internal/plugin-resources.ts (which owns the `<app>-<id>-<name>[-staging]` naming rule,
# and the `<APP>_<ID>_<NAME>[_STAGING]` one for KV). It travels in the ENVIRONMENT rather than in
# argv or a temp file: nothing in it is secret, nothing is left on disk, and the redaction rule
# below is unchanged — the connection string is still the one thing that never reaches a log.
# It only ever carries the types an account has to CREATE — kv, queue, r2. A plugin's `workflow` and
# `durable_object` bindings are written into both tomls by `pnpm provision cloudflare <env>` and
# registered by `wrangler deploy` from there, so nothing about them reaches this script.
# An unsupported type (`d1`, `vectorize`, `analytics_engine`…) is a loud refusal naming the type,
# never a silent skip: a binding that is quietly not created is a Worker that deploys and 503s.
#
# Workflows, Durable Objects and the Workers AI binding need no create step: `wrangler deploy`
# registers them. Workflow names are ACCOUNT-scoped, so the staging toml MUST use
# `<app>-agent-run-staging` — and the same rule applies to a PLUGIN's workflow, whose name
# `pnpm provision cloudflare <env>` derives as `<app>-<id>-<name>[-staging]`.
#
# Nothing here writes to git. The secret connection string is passed to wrangler only (it is an
# argument of that one `wrangler hyperdrive create` process) and is redacted from every echoed line.
set -euo pipefail

ENV_NAME=""
APP_ARG=""
APPLY=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --force) FORCE=1 ;;
    --help|-h) ENV_NAME="" ; break ;;
    --*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *) if [ -z "$ENV_NAME" ]; then ENV_NAME="$arg"; elif [ -z "$APP_ARG" ]; then APP_ARG="$arg"; else echo "unexpected argument: $arg" >&2; exit 2; fi ;;
  esac
done
case "$ENV_NAME" in
  staging|production) ;;
  *) echo "usage: [DATABASE_DRIVER=neon|postgres] [DIRECT_DATABASE_URL=…] [PLUGIN_RESOURCES='[{\"type\":\"kv\",\"name\":\"…\",\"binding\":\"…\"}]'] bash $0 <staging|production> [app-name] [--apply] [--force]" >&2; exit 2 ;;
esac

# apps/web — the package that owns the tomls and the wrangler devDependency (NOT the workspace root).
WEB_DIR="$(cd "$(dirname "$0")/../../../apps/web" && pwd)"
cd "$WEB_DIR"

APP="${APP_ARG:-$(sed -n 's/^name *= *"\([^"]*\)".*/\1/p' wrangler.toml | head -1)}"
if [ -z "$APP" ]; then echo "could not read \`name\` from wrangler.toml; pass [app-name]" >&2; exit 2; fi
APP_UPPER="$(printf '%s' "$APP" | tr '[:lower:]-' '[:upper:]_')"

if [ "$ENV_NAME" = "staging" ]; then
  TOML="wrangler.staging.toml"; SUFFIX="-staging"; KV_SUFFIX="_STAGING"
else
  TOML="wrangler.toml"; SUFFIX=""; KV_SUFFIX=""
fi

HYPERDRIVE_NAME="${APP}-${ENV_NAME}"
# NEON_DATABASE_URL is its older name, still read.
DIRECT_DATABASE_URL="${DIRECT_DATABASE_URL:-${NEON_DATABASE_URL:-}}"
DRIVER="${DATABASE_DRIVER:-$(sed -n 's/^DATABASE_DRIVER *= *"\([^"]*\)".*/\1/p' "$TOML" | head -1)}"
DRIVER="${DRIVER:-postgres}"
case "$DRIVER" in
  neon|postgres) ;;
  *) echo "DATABASE_DRIVER must be neon or postgres (got \"$DRIVER\")" >&2; exit 2 ;;
esac
# DATA_JURISDICTION (`pnpm provision database` writes it from the database's region): the buckets and
# the KV namespace are created in it. A jurisdiction is fixed at creation, so an existing resource
# is never moved (docs/DEPLOY.md § Moving an existing app into a jurisdiction).
JURISDICTION="$(sed -n 's/^DATA_JURISDICTION *= *"\([^"]*\)".*/\1/p' "$TOML" | head -1)"
case "$JURISDICTION" in
  ""|eu|us|fedramp) ;;
  *) echo "DATA_JURISDICTION must be eu, us, fedramp or blank (got \"$JURISDICTION\")" >&2; exit 2 ;;
esac
J_ARGS=()
[ -n "$JURISDICTION" ] && J_ARGS=(--jurisdiction "$JURISDICTION")
MOVE_DOC="docs/DEPLOY.md § Moving an existing app into a jurisdiction"
KV_NAME="${APP_UPPER}_RATE_LIMIT${KV_SUFFIX}"
QUEUE_NAME="${APP}-jobs${SUFFIX}"
DLQ_NAME="${APP}-jobs-dlq${SUFFIX}"
BUCKET_NAME="${APP}-files${SUFFIX}"

wr() { pnpm exec wrangler "$@"; }
# Every echoed wrangler line passes through this: connection strings never reach the terminal.
redact() { sed -E 's#postgres[a-z]*://[^ "'"'"']*#<redacted>#g'; }

# The id a SUCCESSFUL `wrangler … create` printed, read from its labelled field only: the JSON or
# toml snippet (`"id": "<hex>"`, `id = "<hex>"`) or "Created new Hyperdrive … config: <hex>". Never
# the first 32-hex string: a failed call prints the API path, and that holds the ACCOUNT id.
created_id() {
  printf '%s\n' "$1" | sed -nE \
    -e 's/.*"id"[[:space:]]*:[[:space:]]*"([0-9a-f]{32})".*/\1/p' \
    -e 's/^[[:space:]]*id[[:space:]]*=[[:space:]]*"([0-9a-f]{32})".*/\1/p' \
    -e 's/.*Created new Hyperdrive[^:]*config:[[:space:]]*([0-9a-f]{32}).*/\1/p' | head -1
}

# ---- preflight ------------------------------------------------------------------------------
if ! command -v pnpm >/dev/null 2>&1; then echo "pnpm not found (npm i -g pnpm)" >&2; exit 1; fi
if ! wr whoami >/dev/null 2>&1; then
  echo "wrangler is not authenticated. Run: pnpm --filter ./apps/web exec wrangler login   (or export CLOUDFLARE_API_TOKEN)" >&2
  exit 1
fi
if [ "$DRIVER" = "postgres" ]; then
  if [ -z "${DIRECT_DATABASE_URL:-}" ]; then
    echo "DIRECT_DATABASE_URL is required under DATABASE_DRIVER=postgres (direct host of the ${ENV_NAME} Postgres)." >&2
    exit 1
  fi
  case "$DIRECT_DATABASE_URL" in
    *-pooler.*) echo "warning: DIRECT_DATABASE_URL uses the -pooler host; Hyperdrive should point at the DIRECT host." >&2 ;;
  esac
fi

echo "== ${APP} / ${ENV_NAME} → ${TOML} (DATABASE_DRIVER=${DRIVER}, DATA_JURISDICTION=${JURISDICTION:-none})"
echo

# ---- the resource list --------------------------------------------------------------------
# TYPE<TAB>NAME<TAB>BINDING per line: the app’s own (Hyperdrive only under postgres), then
# whatever PLUGIN_RESOURCES declares.
RESOURCE_LIST="$(printf '%s\t%s\t%s\n' \
  kv         "$KV_NAME"         RATE_LIMIT_KV \
  queue      "$QUEUE_NAME"      JOBS_QUEUE \
  queue      "$DLQ_NAME"        - \
  r2         "$BUCKET_NAME"     FILES)"
if [ "$DRIVER" = "postgres" ]; then
  RESOURCE_LIST="$(printf '%s\t%s\t%s\n' hyperdrive "$HYPERDRIVE_NAME" HYPERDRIVE)
${RESOURCE_LIST}"
fi
KIT_RESOURCE_COUNT="$(printf '%s\n' "$RESOURCE_LIST" | grep -c .)"

if [ -n "${PLUGIN_RESOURCES:-}" ]; then
  EXTRA="$(printf '%s' "$PLUGIN_RESOURCES" | node -e '
    let s=""; process.stdin.on("data", d => (s += d)).on("end", () => {
      let list;
      try { list = JSON.parse(s) } catch (e) {
        console.error("PLUGIN_RESOURCES is not valid JSON: " + e.message); process.exit(2)
      }
      if (!Array.isArray(list)) { console.error("PLUGIN_RESOURCES must be a JSON array"); process.exit(2) }
      const supported = ["kv", "queue", "r2"];
      for (const r of list) {
        if (!r || !supported.includes(r.type)) {
          console.error("unsupported plugin resource type " + JSON.stringify(r && r.type) +
            " for binding " + JSON.stringify(r && r.binding) + " (creatable: " + supported.join(", ") +
            "). workflow and durable_object are written into the tomls and registered by " +
            "wrangler deploy, so they never reach this script; anything else has to be created " +
            "and added to BOTH tomls by hand.");
          process.exit(2)
        }
        if (!r.name || !r.binding) { console.error("plugin resource needs name and binding: " + JSON.stringify(r)); process.exit(2) }
        process.stdout.write(r.type + "\t" + r.name + "\t" + r.binding + "\n")
      }
    })')"
  if [ -n "$EXTRA" ]; then
    RESOURCE_LIST="${RESOURCE_LIST}
${EXTRA}"
  fi
fi

# ---- one find-or-create per type ------------------------------------------------------------
# Each sets RESULT_ID (empty for the name-referenced types) rather than echoing it, so the log
# lines below stay on stdout where a human reads them.
RESULT_ID=""

ensure_hyperdrive() {
  local name="$1"
  # `wrangler hyperdrive list` prints a table; match the name column and take the id column.
  RESULT_ID="$(wr hyperdrive list 2>/dev/null | awk -v n="$name" '$0 ~ "[| ]"n"[| ]" { for (i=1;i<=NF;i++) if ($i ~ /^[0-9a-f]{32}$/) { print $i; exit } }')"
  if [ -n "$RESULT_ID" ]; then
    echo "hyperdrive  ${name}  exists  id=${RESULT_ID}"
    return
  fi
  echo "hyperdrive  ${name}  creating…"
  local status
  set +e
  # No read cache: it answers a read after the row it read has changed, and nothing clears it.
  OUT="$(wr hyperdrive create "$name" --caching-disabled --connection-string="$DIRECT_DATABASE_URL" 2>&1 | redact)"
  status=$?
  set -e
  RESULT_ID=""
  [ "$status" = "0" ] && RESULT_ID="$(created_id "$OUT")"
  if [ -z "$RESULT_ID" ]; then
    printf '%s\n' "$OUT" >&2
    if printf '%s' "$OUT" | grep -qiE 'paid|plan|upgrade|not (available|enabled)|10021|entitle'; then
      echo "Hyperdrive requires Workers Paid: https://dash.cloudflare.com/?to=/:account/workers/plans" >&2
    fi
    echo "could not create the Hyperdrive config or read its id" >&2; exit 1
  fi
  echo "hyperdrive  ${name}  created id=${RESULT_ID}"
}

ensure_kv() {
  local name="$1"
  RESULT_ID="$(wr kv namespace list 2>/dev/null | node -e '
    let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
      try { const a=JSON.parse(s.slice(s.indexOf("["))); const m=a.find(x=>x.title===process.argv[1]||x.title.endsWith("-"+process.argv[1])); if(m) console.log(m.id) } catch {}
    })' "$name")"
  if [ -n "$RESULT_ID" ]; then
    echo "kv          ${name}  exists  id=${RESULT_ID}"
    # The list does not say where a namespace was created, and one is never moved.
    if [ -n "$JURISDICTION" ]; then
      echo "            one created before DATA_JURISDICTION stays outside ${JURISDICTION}: ${MOVE_DOC}"
    fi
    return
  fi
  echo "kv          ${name}  creating${JURISDICTION:+ in jurisdiction ${JURISDICTION}}…"
  RESULT_ID=""
  if OUT="$(wr kv namespace create "$name" ${J_ARGS[@]+"${J_ARGS[@]}"} 2>&1)"; then RESULT_ID="$(created_id "$OUT")"; fi
  if [ -z "$RESULT_ID" ]; then echo "$OUT" >&2; echo "could not create the KV namespace or read its id" >&2; exit 1; fi
  echo "kv          ${name}  created id=${RESULT_ID}"
}

ensure_queue() {
  local name="$1"
  RESULT_ID=""
  if ! wr queues list 2>/dev/null | grep -qE "(^|[^A-Za-z0-9_-])${name}([^A-Za-z0-9_-]|$)"; then
    wr queues create "$name"
  fi
  echo "queue       ${name}  (name-referenced; no id to paste)"
}

ensure_r2() {
  local name="$1"
  RESULT_ID=""
  # `r2 bucket list` lists one jurisdiction's buckets: the default's without the flag.
  if ! wr r2 bucket list ${J_ARGS[@]+"${J_ARGS[@]}"} 2>/dev/null | grep -qE "name: *${name}\$"; then
    # A bucket made before DATA_JURISDICTION is not moved, and an empty one beside it would hide
    # its files from the app: refuse, and say how to move it.
    if [ -n "$JURISDICTION" ] && wr r2 bucket list 2>/dev/null | grep -qE "name: *${name}\$"; then
      echo "r2          ${name}  exists OUTSIDE jurisdiction ${JURISDICTION}, and a bucket's jurisdiction never changes." >&2
      echo "            Nothing was created. Move it (${MOVE_DOC}), or blank DATA_JURISDICTION in both tomls." >&2
      exit 1
    fi
    # The list can miss a bucket a moment-old partial run created (or one past its first page):
    # "already exists" (code 10004) from create is that bucket, so find-or-create still holds.
    local out
    if ! out="$(wr r2 bucket create "$name" ${J_ARGS[@]+"${J_ARGS[@]}"} 2>&1)"; then
      if printf '%s' "$out" | grep -qiE 'already exists|10004'; then
        echo "r2          ${name}  exists (create said so)"
        return
      fi
      printf '%s\n' "$out" >&2
      exit 1
    fi
  fi
  echo "r2          ${name}  (name-referenced; no id to paste)${JURISDICTION:+, jurisdiction ${JURISDICTION}}"
}

HD_ID=""
KV_ID=""
# The driver goes first: under postgres it creates the [[hyperdrive]] block --hyperdrive-id patches.
LOCAL_DB_URL="$( [ -f .dev.vars ] && sed -n 's/^DATABASE_URL=//p' .dev.vars | head -1 || true)"
PATCH_ARGS=(--database-driver "$DRIVER")
if [ "$DRIVER" = "postgres" ] && [ -n "$LOCAL_DB_URL" ]; then
  PATCH_ARGS+=(--local-connection-string "$LOCAL_DB_URL")
fi
while IFS="$(printf '\t')" read -r RTYPE RNAME RBINDING; do
  [ -z "${RTYPE:-}" ] && continue
  case "$RTYPE" in
    hyperdrive)
      ensure_hyperdrive "$RNAME"; HD_ID="$RESULT_ID"
      PATCH_ARGS+=(--hyperdrive-id "$HD_ID") ;;
    kv)
      ensure_kv "$RNAME"
      if [ "$RBINDING" = "RATE_LIMIT_KV" ]; then
        KV_ID="$RESULT_ID"; PATCH_ARGS+=(--kv-id "$KV_ID")
      else
        PATCH_ARGS+=(--binding "{\"type\":\"kv\",\"binding\":\"${RBINDING}\",\"id\":\"${RESULT_ID}\"}")
      fi ;;
    queue)
      ensure_queue "$RNAME"
      # `-` = no binding (the jobs dead-letter queue is named by the consumer block, never bound).
      [ "$RBINDING" = "JOBS_QUEUE" ] || [ "$RBINDING" = "-" ] || \
        PATCH_ARGS+=(--binding "{\"type\":\"queue\",\"binding\":\"${RBINDING}\",\"name\":\"${RNAME}\"}") ;;
    r2)
      ensure_r2 "$RNAME"
      [ "$RBINDING" = "FILES" ] || \
        PATCH_ARGS+=(--binding "{\"type\":\"r2\",\"binding\":\"${RBINDING}\",\"name\":\"${RNAME}\"}") ;;
    *) echo "unsupported resource type: ${RTYPE}" >&2; exit 2 ;;
  esac
done <<EOF
${RESOURCE_LIST}
EOF

# ---- apply / output -------------------------------------------------------------------------
if [ "$APPLY" = "1" ]; then
  FORCE_FLAG=""; [ "$FORCE" = "1" ] && FORCE_FLAG="--force"
  # shellcheck disable=SC2086
  pnpm exec tsx ../../packages/kit-tools/src/provision/patch-toml.ts "$TOML" ${PATCH_ARGS[@]+"${PATCH_ARGS[@]}"} $FORCE_FLAG
fi

cat <<EOT

== ${TOML}: ==

DATABASE_DRIVER = "${DRIVER}"
$( [ "$DRIVER" = "postgres" ] && printf '[[hyperdrive]]  binding = "HYPERDRIVE"      id = "%s"' "$HD_ID" || printf '(no [[hyperdrive]] block — the Worker reads the DATABASE_URL secret: pnpm provision secrets %s)' "$ENV_NAME")
[[kv_namespaces]] binding = "RATE_LIMIT_KV" id = "${KV_ID}"

EOT
if [ "$APPLY" != "1" ]; then
cat <<EOT
Paste the ids above into apps/web/${TOML} (or re-run with --apply, which also sets DATABASE_DRIVER
and adds or removes the [[hyperdrive]] block). The other toml must match: a [[hyperdrive]] block in
both or neither (the parity test).

EOT
fi
cat <<EOT
Then (from the workspace root):
  REQUIRE_PROVISIONED=1 pnpm --filter ./apps/web test:config   # parity test must pass with no <PLACEHOLDER> left
  git diff apps/web/${TOML}                                    # review; ids are not secrets and are committed
Name-referenced resources for this environment (already declared in ${TOML}):
  queue      = "${QUEUE_NAME}"
  dead_letter_queue = "${DLQ_NAME}"   # [[queues.consumers]]; no consumer bound to it
  bucket     = "${BUCKET_NAME}"
  workflow   = "${APP}-agent-run${SUFFIX}"    # ACCOUNT-scoped: must differ from the other env; registered by wrangler deploy
EOT
if [ -n "${PLUGIN_RESOURCES:-}" ]; then
cat <<EOT
Plugin resources for this environment (D31 — declared in each plugin's plugin.json, named
<app>-<id>-<name>${SUFFIX} / <APP>_<ID>_<NAME>${KV_SUFFIX}, block patched into ${TOML}):
EOT
  printf '%s\n' "$RESOURCE_LIST" | awk -F'\t' -v kit="$KIT_RESOURCE_COUNT" 'NR > kit { printf "  %-11s %-42s binding = \"%s\"\n", $1, $2, $3 }'
fi
