/** `pnpm db:migrate`'s migration step: DATABASE_URL's database, migrated (kit-tools' `migrateCli`). */
import { migrateCli } from '../src/database/migrate'

await migrateCli()
