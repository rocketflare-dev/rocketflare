/**
 * The decision engine behind knowledge facts on labelled pairs of values (`@rocketflare/kit-evals/decisions`). A
 * measurement suite, one small call a case: compare two engines before you change the default, a
 * threshold or the wording of the question.
 */
import { judgeHarness, skipEvals } from '@rocketflare/kit-evals'
import {
  judgementsHarness,
  loadJudgements,
  NoHiddenConflict,
  RightVerdict,
} from '@rocketflare/kit-evals/decisions'
import { describe, it } from 'vitest'
import { describeEval } from 'vitest-evals'

const only = process.env.EVAL_CASE?.split(',').filter(Boolean)
const cases = loadJudgements().filter(c => !only?.length || only.includes(c.id))

if (cases.length === 0) {
  describe('knowledge · decisions', () => {
    it.skip('no labelled pairs under apps/evals/datasets', () => {})
  })
} else {
  describeEval(
    'knowledge · decisions',
    {
      harness: judgementsHarness(),
      judgeHarness,
      judges: [RightVerdict(), NoHiddenConflict()],
      judgeThreshold: null,
      skipIf: () => skipEvals(),
    },
    test => {
      for (const c of cases) {
        test(c.id, async ({ run }) => {
          await run(c)
        })
      }
    }
  )
}
