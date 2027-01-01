/**
 * The driver seam's conformance suite against REAL Neon: what the gate cannot prove, because it
 * runs on one plain Postgres. Kit-only, run by hand on a maintainer's laptop, never in CI
 * (`CONTRIBUTING.md`, "Real Neon").
 *
 *   pnpm kit:neon <project>     # the name of a Neon project kept for this, with nothing in it
 *
 * It makes a branch of the project, runs `pnpm test driver` on it (the remote target:
 * `packages/kit-tools/src/gate/internal/test-plan.mjs`) over the pooled URL, as a deployed Worker
 * connects, and deletes the branch whatever happened. `NEON_API_KEY` (and `NEON_ORG_ID` for a key
 * of several organisations) comes from the environment, then `apps/web/.provision.env`.
 *
 * Exit 0 passed · 1 failed · 2 usage, or no key.
 */

import {
  log,
  ProvisionError,
  ROOT_DIR,
  requireToken,
  run,
  token,
} from '../packages/kit-tools/src/provision/config'
import {
  branchPassword,
  buildConnectionUrl,
  NeonClient,
  pickDatabase,
  pickEndpoint,
  pickRole,
  toPooledNeonUrl,
} from '../packages/kit-tools/src/provision/neon'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'

/**
 * `work` with the environment that points `pnpm test` at a new branch of `projectName`'s default
 * branch. The branch is looked up by name to delete it, so one whose creation failed half-way goes
 * too.
 */
export async function onThrowawayBranch<T>(
  neon: NeonClient,
  projectName: string,
  work: (env: Record<string, string>) => Promise<T>,
  name = `gate-driver-${Date.now()}`
): Promise<T> {
  const project = await neon.findProject(projectName)
  if (!project) throw new ProvisionError(`no Neon project is called ${projectName}`, 2)
  const parent = (await neon.listBranches(project.id)).find(b => b.default ?? b.primary)
  if (!parent) throw new ProvisionError(`${projectName} has no default branch`)
  try {
    const { id: branchId } = await neon.createBranch(project.id, name, parent.id)
    const endpoint = pickEndpoint(await neon.listEndpoints(project.id, branchId))
    const database = pickDatabase(await neon.listDatabases(project.id, branchId))
    const role = pickRole(await neon.listRoles(project.id, branchId), database.owner_name)
    // `fresh`: the branch gets a password of its own, never the parent's.
    const { password } = await branchPassword(neon, {
      projectId: project.id,
      branchId,
      role,
      fresh: true,
      rotate: false,
    })
    const url = buildConnectionUrl({
      role,
      password,
      host: endpoint.host,
      database: database.name,
    })
    return await work({
      DATABASE_URL: toPooledNeonUrl(url),
      TEST_DATABASE_BRANCH: name,
      TEST_DATABASE_ENDPOINT: endpoint.id,
    })
  } finally {
    const left = (await neon.listBranches(project.id)).find(b => b.name === name)
    if (left) await neon.request('DELETE', `/projects/${project.id}/branches/${left.id}`)
  }
}

async function main(args: string[]): Promise<number> {
  const [project] = args
  if (args.length !== 1 || !project || project.startsWith('-')) {
    console.error('usage: pnpm kit:neon <project>   (CONTRIBUTING.md, "Real Neon")')
    return 2
  }
  // Ctrl-C ends the tests, which get it too; this process stays to delete the branch.
  process.on('SIGINT', () => {})
  const neon = new NeonClient(requireToken('NEON_API_KEY'), fetch, false, token('NEON_ORG_ID'))
  const { status } = await onThrowawayBranch(neon, project, env => {
    log(`· Neon branch ${env.TEST_DATABASE_BRANCH} of ${project}, deleted after the run`)
    return run(process.execPath, ['packages/kit-tools/bin/test.mjs', 'driver'], {
      cwd: ROOT_DIR,
      env,
      allowFailure: true,
    })
  })
  return status
}

if (isEntry(import.meta.url)) {
  main(process.argv.slice(2)).then(
    status => process.exit(status),
    err => {
      log(`✖ pnpm kit:neon: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(err instanceof ProvisionError ? err.exitCode : 1)
    }
  )
}
