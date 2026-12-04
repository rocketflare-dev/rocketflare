/**
 * The skill target's pure half (`kit/skill-target.ts`) and the placement scorer: the prompt is the
 * skill as it stands on disk, and an answer's placement is read from its last `Placement:` line.
 */
import { describe, expect, it } from 'vitest'
import { loadDataset } from '../../../packages/kit-evals/src/dataset'
import { PLACEMENTS, parsePlacement, placementScore } from '../../../packages/kit-evals/src/scoring'
import {
  markdownSection,
  skillPrompt,
  stripFrontMatter,
} from '../../../packages/kit-evals/src/skill-target'

describe('parsePlacement', () => {
  it('reads the last Placement line, in plain, bold or code form', () => {
    expect(parsePlacement('A domain.\n\nPlacement: domain')).toBe('domain')
    expect(parsePlacement('**Placement:** `plugin`')).toBe('plugin')
    expect(parsePlacement('**Placement: new-copy**')).toBe('new-copy')
    expect(parsePlacement('Placement: plugin\n…on reflection\nPlacement: domain')).toBe('domain')
  })

  it('is null for no line, an unknown id or two ids', () => {
    expect(parsePlacement('It should be a domain.')).toBeNull()
    expect(parsePlacement('Placement: microservice')).toBeNull()
    expect(parsePlacement('Placement: domain or plugin')).toBeNull()
  })

  it('scores a match 1 and anything else 0, saying what it read', () => {
    expect(placementScore('Placement: domain', 'domain').score).toBe(1)
    expect(placementScore('Placement: plugin', 'domain')).toEqual({
      score: 0,
      rationale: 'placed as plugin, expected domain',
    })
    expect(placementScore('no line', 'domain').score).toBe(0)
  })
})

describe('skillPrompt', () => {
  it('holds the skill body without its front matter, then each document', () => {
    const prompt = skillPrompt('rf-how-do-i', [
      { path: 'docs/POSITIONING.md' },
      { path: 'docs/CONCEPTS.md', section: '20. App domains' },
    ])
    expect(prompt).toContain('<skill name="rf-how-do-i">')
    expect(prompt).not.toMatch(/^name: rf-how-do-i$/m)
    expect(prompt).toContain('Then: domain, plugin, or core?')
    expect(prompt).toContain('<document path="docs/POSITIONING.md">')
    expect(prompt).toContain('## 20. App domains')
    expect(prompt).not.toContain('## 19. MCP server')
  })

  it('names a missing section', () => {
    expect(() => markdownSection('## A\nx', 'B', 'doc.md')).toThrow('doc.md: no "## B" section')
    expect(stripFrontMatter('---\na: 1\n---\nbody')).toBe('body')
  })
})

describe('how-do-i dataset', () => {
  it('gives every case a known placement and a rubric', () => {
    const cases = loadDataset('how-do-i')
    expect(cases.find(c => c.id === 'expenses-approval')?.expected.output).toBe('domain')
    for (const c of cases) {
      expect(PLACEMENTS, c.id).toContain(c.expected.output)
      expect(c.expected.rubric, c.id).toBeTruthy()
      expect(typeof c.input, c.id).toBe('string')
    }
  })
})
