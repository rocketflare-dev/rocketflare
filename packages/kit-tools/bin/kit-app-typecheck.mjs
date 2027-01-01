#!/usr/bin/env node
/**
 * The gate's typecheck step, second half: the kit's fixture app program
 * (`apps/web/tsconfig.kit-app.json`), wired by the kit, never by an app's script. Whether it runs
 * is `kitAppTypecheckPlan` (`../src/gate/gate-lib.mjs`): always in the kit repository; in an app
 * only when it edited a kit package (`kit:verify`), a failure then attributed to the edit.
 * Exit: 0 passed or skipped, else tsc's.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { KIT_APP_PROGRAM, kitAppFailureLines, kitAppTypecheckPlan } from '../src/gate/gate-lib.mjs'
import { firstError, openTimings } from '../src/gate/timings.mjs'
import { isKitRepository } from '../src/repository/kit-repository.mjs'
import { EXIT, editedPackageIds, verifyTree } from '../src/upgrade/verify-lib.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const timings = openTimings(ROOT)
// Only inside a gate: by itself it is no run to keep the times of.
const part = timings.parent
  ? timings.begin({ kind: 'package', name: KIT_APP_PROGRAM, parent: timings.parent })
  : null
const kitRepository = isKitRepository(ROOT)
const hasProgram = existsSync(path.join(ROOT, KIT_APP_PROGRAM))

let edited = null
if (hasProgram && !kitRepository) {
  try {
    const report = verifyTree(ROOT)
    if (report.exitCode !== EXIT.cannotVerify) {
      edited = editedPackageIds(report).filter(id => id.startsWith('kit-'))
    }
  } catch {}
}
const plan = kitAppTypecheckPlan({ hasProgram, kitRepository, edited })
if (!plan.run) {
  console.log(`· the kit's fixture app program: skipped (${plan.why})`)
  part?.end('skipped')
  process.exit(0)
}
console.log(`· the kit's fixture app program (${KIT_APP_PROGRAM}): ${plan.why}`)
const dir = path.dirname(KIT_APP_PROGRAM)
const r = spawnSync(
  'pnpm',
  ['--filter', `./${dir}`, 'exec', 'tsc', '--noEmit', '-p', path.basename(KIT_APP_PROGRAM)],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
)
process.stdout.write(r.stdout ?? '')
process.stderr.write(r.stderr ?? '')
const status = r.status ?? 1
part?.end(status === 0 ? 'passed' : 'failed', { message: status === 0 ? '' : firstError(r.stdout) })
if (status !== 0 && plan.edited.length > 0) {
  for (const line of kitAppFailureLines(`${r.stdout ?? ''}${r.stderr ?? ''}`, plan.edited)) {
    console.error(line)
  }
}
process.exit(status)
