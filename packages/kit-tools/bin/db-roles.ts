/** `pnpm db:roles` and `db:migrate`'s role and grant phases (kit-tools' `dbRolesCli`). */
import { dbRolesCli } from '../src/database/db-roles'

await dbRolesCli()
