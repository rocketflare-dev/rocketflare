/**
 * `/rf-how-do-i` step 0 — where a piece of work goes (`docs/POSITIONING.md`, `docs/CONCEPTS.md`
 * §20). A model is given the skill as its instructions, with the documents step 0 sends it to,
 * then a request in an app that already exists. "Add expenses approval" must come back as an
 * app DOMAIN, not a plugin and not a new copy; the contrasting cases are a reusable connector
 * (plugin), a new customer (an organisation in the app), a data-residency contract (a new copy)
 * and a process that lives inside Salesforce (buy).
 *
 * `expected.output` is the placement, scored by `PlacementJudge` from the answer's last
 * `Placement:` line; `RubricJudge` grades the reason. Changing the skill, POSITIONING or §20
 * changes the prompt hash, so `--compare` reads a skill edit as a prompt change.
 *
 * `pnpm eval how-do-i`. Needs a chat model key; never in the gate.
 */
import {
  describeCases,
  loadDataset,
  PlacementJudge,
  RubricJudge,
  skillHarness,
} from '@rocketflare/kit-evals'

const TASK = `Answer step 0 of the skill only: the plugin check (the list above is what \`pnpm plugin list --available\` printed), then "domain, plugin or core?". You cannot run commands or ask a question back in this turn, so give your recommendation and its reason as you would say it to them, in a few short paragraphs. Where the right answer is none of domain, plugin or core, say so: a new organisation in the app, a new copy of the kit, or buying a product instead.

End with one line, exactly: \`Placement: <domain|plugin|core|tenant|new-copy|buy>\``

describeCases('skills · how-do-i', {
  harness: skillHarness({
    skill: 'rf-how-do-i',
    docs: [
      { path: 'docs/POSITIONING.md' },
      { path: 'docs/CONCEPTS.md', section: '20. App domains' },
    ],
    task: TASK,
  }),
  judges: [PlacementJudge(), RubricJudge()],
  cases: loadDataset('how-do-i'),
})
