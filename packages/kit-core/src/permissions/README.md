# kit-core: permissions

The role matrix, abilities, actors, and the row predicates that follow from them. What each role holds:
`docs/roles-table.md` (generated: `pnpm web roles:table`). Changing it in an app, and adding a role:
`.claude/skills/rf-how-do-i/roles.md`. Paths starting with `src/` are from kit-core's root.

## The matrix

- `kitRoles` (`roles.ts`) is the default. An app passes its own as `kit.roles`:
  `withCells(kitRoles, 'member', { Invitation: [] })`, and `withAppRoles` for roles it adds
- **Narrow a role by replacing its cell, never with `cannot`**: CASL lets a later rule undo an earlier one
- `checkMatrix` refuses a matrix that breaks the owner's governance or widens support, and the app does
  not start
- **Never compare a role name to decide a power**: an app adds roles. Ask `seesAllRows(auth, unit?)`,
  `holdsIn(auth, unit, action, subject)` or `rolesThatCan(…)`
- **Never gate on `access Feature:<name>`**: `manage all` and support's `access all` satisfy it whatever
  the deployment ships. Read `auth.features`

## Conditions and actors

- A conditional cell is data over the subject's declared fields (`SUBJECT_FIELDS`), as
  `{ actions, when: { ownerUserId: actorRef('userId') } }`. With no person behind the request it matches
  nothing
- **Check a record of `AgentRun`, `Document` or `File` by instance**:
  `ability.can('delete', tenantInstance('Document', row, auth.tenantId))`, in the UI
  `instanceOf('Document', doc)`. A check by name answers yes when any record could match, so it is a gate
  at most
- A list takes its `WHERE` from the same rules: `rulesToSql(ability, action, subject, columns)`. `false`
  means no rows, `undefined` every row
- A condition never names the tenant: the query does
- An `Actor` is a `person` (with `via`: session, API key, MCP, a run's requester, a callback), a unit's
  `system` actor (`onBehalfOf` when it stands in for a person), or the `public`. It is built only where a
  caller is authenticated, and `systemActor` only by the dispatchers. Take it from the context
  (`auth.actor`, `ctx.actor`); never build one

## Units

- A unit declares its nouns in `subjects` and its rules in `grants`, additive and over its own subjects
  only, never a cell of this matrix
- A domain grant raises a person's role inside one unit and moves no core cell
- **Who may open a unit is `auth.domains`, not the ability**: a global admin's `manage all` must not open a
  unit an admin turned off

## Row visibility

- `accessScopeOf(auth)` feeds a resource's predicate, beside the tenant predicate
- `fullAccessScope` is for maintenance only
- In an `EXISTS` subquery use a literal alias: a column object takes whatever alias is in scope, compiles,
  and returns wrong rows. A raw predicate cannot go into `db.query.X.findFirst`: use `db.select()`
- A value a plugin needs while its module loads goes in the leaf `internal/access-sql.ts`
- `src/org/group-admin.ts` and `src/org/internal/groups.ts` stay apart: merging them closes an import
  cycle through `internal/access.ts`

## Adding a subject

1. `CORE_SUBJECTS` in `packages/kit-contracts/src/registry/permissions.ts`
2. A cell per role in `kitRoles`: `manage` for owner, admin and support, `read` for member. Give a member
   `manage` only where the service filters by the person
3. `pnpm web roles:table`

Who may answer an agent's question is `canAnswerRun` in kit-agents, not a cell: the approver policy is the
agent's code.
