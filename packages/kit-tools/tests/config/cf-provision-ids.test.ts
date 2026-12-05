/**
 * `packages/kit-tools/bin/cf-provision.sh` — the ids it reads back from `wrangler … create`. A
 * failed create prints the Cloudflare API path, which holds the ACCOUNT id: a parser that takes the
 * first 32-hex string reads that as the Hyperdrive (or KV) id, and `--apply` then patches the
 * account id into both tomls. Each case runs a copy of the script in a temp tree with a fake `pnpm`
 * whose `exec wrangler …` prints what the real one prints.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPT = resolve(__dirname, '../../bin/cf-provision.sh')
const ACCOUNT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const HD_ID = '0123456789abcdef0123456789abcdef'
const KV_ID = 'fedcba9876543210fedcba9876543210'

const FAKE_PNPM = `#!/bin/sh
[ "$1" = exec ] && [ "$2" = wrangler ] || exit 99
shift 2
case "$*" in
  whoami) exit 0 ;;
  "hyperdrive list") exit 0 ;;
  "hyperdrive create"*) printf '%s\\n' "$FAKE_HD_OUT"; exit "\${FAKE_HD_STATUS:-0}" ;;
  "kv namespace list") echo '[]' ;;
  "kv namespace create"*) printf '%s\\n' "$FAKE_KV_OUT"; exit "\${FAKE_KV_STATUS:-0}" ;;
  "queues list"|"r2 bucket list") exit 0 ;;
  "queues create"*|"r2 bucket create"*) exit 0 ;;
  *) echo "unexpected wrangler call: $*" >&2; exit 98 ;;
esac
`

const apiFailure = (path: string) =>
  `✘ [ERROR] A request to the Cloudflare API (/accounts/${ACCOUNT}/${path}) failed.\n\n  Hyperdrive requires a paid plan [code: 2009]`

const HD_OK = `🚧 Creating 'demo-staging'\n✅ Created new Hyperdrive PostgreSQL config: ${HD_ID}\nTo access your new Hyperdrive Config in your Worker, add the following snippet to your configuration file:\n{\n  "hyperdrive": [\n    {\n      "binding": "HYPERDRIVE",\n      "id": "${HD_ID}"\n    }\n  ]\n}`
const KV_OK = `🌀 Creating namespace with title "DEMO_RATE_LIMIT_STAGING"\n✨ Success!\nAdd the following to your configuration file in your kv_namespaces array:\n[[kv_namespaces]]\nbinding = "DEMO_RATE_LIMIT_STAGING"\nid = "${KV_ID}"`

function run(env: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'rf-cf-provision-'))
  mkdirSync(join(root, 'packages/kit-tools/bin'), { recursive: true })
  mkdirSync(join(root, 'apps/web'), { recursive: true })
  mkdirSync(join(root, 'stub'))
  copyFileSync(SCRIPT, join(root, 'packages/kit-tools/bin/cf-provision.sh'))
  writeFileSync(join(root, 'apps/web/wrangler.toml'), 'name = "demo"\n')
  writeFileSync(
    join(root, 'apps/web/wrangler.staging.toml'),
    'name = "demo-staging"\n[vars]\nDATABASE_DRIVER = "postgres"\n'
  )
  writeFileSync(join(root, 'stub/pnpm'), FAKE_PNPM)
  chmodSync(join(root, 'stub/pnpm'), 0o755)
  const result = spawnSync(
    'bash',
    [join(root, 'packages/kit-tools/bin/cf-provision.sh'), 'staging'],
    {
      encoding: 'utf8',
      env: {
        PATH: `${join(root, 'stub')}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: root,
        NEON_DATABASE_URL: 'postgresql://u:secret@ep-x.neon.tech/db',
        ...env,
      } as unknown as NodeJS.ProcessEnv,
    }
  )
  return { code: result.status, out: `${result.stdout}\n${result.stderr}` }
}

describe('cf-provision.sh reads a created id only from a successful create', () => {
  it('reads the Hyperdrive and KV ids from their labelled fields', () => {
    const { code, out } = run({ FAKE_HD_OUT: HD_OK, FAKE_KV_OUT: KV_OK })
    expect(code).toBe(0)
    expect(out).toContain(`hyperdrive  demo-staging  created id=${HD_ID}`)
    expect(out).toContain(`id = "${KV_ID}"`)
  })

  it('a failed Hyperdrive create stops, and never offers the account id as the Hyperdrive id', () => {
    const { code, out } = run({
      FAKE_HD_OUT: apiFailure('hyperdrive/configs'),
      FAKE_HD_STATUS: '1',
      FAKE_KV_OUT: KV_OK,
    })
    expect(code).not.toBe(0)
    expect(out).toContain('could not create the Hyperdrive config')
    expect(out).not.toContain(`id=${ACCOUNT}`)
    expect(out).not.toContain(`id = "${ACCOUNT}"`)
  })

  it('a create that exits 0 without a labelled id is refused too', () => {
    const { code, out } = run({ FAKE_HD_OUT: apiFailure('hyperdrive/configs'), FAKE_KV_OUT: KV_OK })
    expect(code).not.toBe(0)
    expect(out).not.toContain(`id=${ACCOUNT}`)
  })

  it('a failed KV create stops, and never offers the account id as the namespace id', () => {
    const { code, out } = run({
      FAKE_HD_OUT: HD_OK,
      FAKE_KV_OUT: apiFailure('storage/kv/namespaces'),
      FAKE_KV_STATUS: '1',
    })
    expect(code).not.toBe(0)
    expect(out).toContain('could not create the KV namespace')
    expect(out).not.toContain(`id = "${ACCOUNT}"`)
  })
})
