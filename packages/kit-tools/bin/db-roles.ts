/** `pnpm db:roles` and `db:migrate`'s role and grant phases (kit-tools' `dbRolesCli`). */
import path from 'node:path'
import { dbRolesCli } from '../src/database/db-roles'

// The repository root, whose `.rocketflare.json` may name a replanted app's legacy role.
await dbRolesCli({ root: path.resolve(import.meta.dirname, '../../..') })
