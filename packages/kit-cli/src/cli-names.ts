/**
 * The names the CLI runs under: its command, the prefix of its environment variables, the
 * directory its config lives in, the prefix the server gives an API key, and the version it
 * reports. They are the APP's, not the kit's: the entry (`cli.ts`) passes them, and nothing below
 * it names the app or reads the app's `package.json`.
 */
export interface CliNames {
  /** The command a person types, and the `package.json` `bin` key (`my-app`). */
  readonly bin: string
  /** The prefix of every environment variable the CLI reads (`MY_APP` → `MY_APP_API_KEY`). */
  readonly envPrefix: string
  /** The config directory under `$HOME` (`.my-app` → `~/.my-app/config.json`). */
  readonly configDir: string
  /** The prefix of the server's API keys (`my_app_`): a redacted key shows it and four more. */
  readonly apiKeyPrefix: string
  /** The app's CLI version (its `package.json` `version`): `--version` and the User-Agent. */
  readonly version: string
}

/** The environment variables the CLI reads, under the app's prefix. */
interface CliEnvNames {
  readonly apiKey: string
  readonly url: string
  readonly configDir: string
  readonly debug: string
}

export function envNames(names: Pick<CliNames, 'envPrefix'>): CliEnvNames {
  return {
    apiKey: `${names.envPrefix}_API_KEY`,
    url: `${names.envPrefix}_URL`,
    configDir: `${names.envPrefix}_CONFIG_DIR`,
    debug: `${names.envPrefix}_DEBUG`,
  }
}
