/**
 * The replant's entity-type supplement: SQL that renames a copy's bare knowledge entity types
 * (`customer`, registered in the 0.x `APP_ENTITY_TYPES`) to the domain-prefixed names 1.0
 * requires (`sales.customer`), in every column that stores one.
 *
 * A type is stored in five places: `knowledge_entities.type` and `.promoted_type`,
 * `knowledge_facts.entity_type`, `knowledge_value_judgements.entity_type`, and the middle segment
 * of `knowledge_facts.value_ref` (`<kind>:<type>:<id>`, the entity a `refs` key names; the id is
 * last and may itself hold a colon). Nothing else holds one: `possible_matches` carries ids and
 * labels only, and a judgement's `value_a` / `value_b` are never an entity reference (a fact with
 * a `value_ref` is never judged as text). Chat transcripts, run events and spans keep the old
 * name as history.
 *
 * `renameEntityTypesSql(renames)` answers one script, in one transaction. Every name is checked
 * against its form before it is written into the SQL, so the output carries no other text.
 * `apps/web/tests/kit-only/replant-entity-types.test.ts` runs it against real rows.
 */

/** A 0.x app type: a bare snake_case name, no dot. */
export const BARE_ENTITY_TYPE_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/

/** A 1.0 type: `<unit id>.<snake_case name>` (the kit's `ENTITY_TYPE_RE`). */
export const PREFIXED_ENTITY_TYPE_RE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/

/**
 * The statements for one rename, in order. `from` and `to` are checked by `renameEntityTypesSql`
 * before they reach here; `from` has no regular-expression metacharacters by its form.
 * @param {{ from: string, to: string }} rename
 * @returns {string[]}
 */
function statementsFor({ from, to }) {
  return [
    `UPDATE knowledge_entities SET type = '${to}' WHERE type = '${from}';`,
    `UPDATE knowledge_entities SET promoted_type = '${to}' WHERE promoted_type = '${from}';`,
    `UPDATE knowledge_facts SET entity_type = '${to}' WHERE entity_type = '${from}';`,
    `UPDATE knowledge_value_judgements SET entity_type = '${to}' WHERE entity_type = '${from}';`,
    `UPDATE knowledge_facts SET value_ref = regexp_replace(value_ref, '^([^:]+):${from}:', '\\1:${to}:') WHERE split_part(value_ref, ':', 2) = '${from}';`,
  ]
}

/**
 * @param {readonly { from: string, to: string }[]} renames
 * @returns {string} the supplement, `BEGIN;` … `COMMIT;`
 */
export function renameEntityTypesSql(renames) {
  if (renames.length === 0) throw new Error('no entity types to rename')
  const seen = new Set()
  for (const { from, to } of renames) {
    if (!BARE_ENTITY_TYPE_RE.test(from)) {
      throw new Error(`"${from}" is not a bare entity type (snake_case, no dot)`)
    }
    if (!PREFIXED_ENTITY_TYPE_RE.test(to) || to.length > 120) {
      throw new Error(`"${to}" is not a prefixed entity type (<unit id>.name)`)
    }
    if (seen.has(from)) throw new Error(`"${from}" is renamed twice`)
    seen.add(from)
  }
  return ['BEGIN;', ...renames.flatMap(statementsFor), 'COMMIT;', ''].join('\n')
}
