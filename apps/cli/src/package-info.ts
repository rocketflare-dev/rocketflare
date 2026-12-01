/**
 * Package metadata for the CLI: its name and version, from `package.json`. The command's own
 * name is the app's, passed by the entry (`cli.ts`, `CliNames`).
 */
import pkg from '../package.json'

export const PACKAGE_NAME: string = pkg.name
export const VERSION: string = pkg.version
