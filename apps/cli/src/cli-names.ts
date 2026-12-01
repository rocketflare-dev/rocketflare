/**
 * The names the CLI runs under: its command, the prefix of its environment variables, the
 * directory its config lives in, and the prefix the server gives an API key. They are the APP's,
 * not the kit's: the entry (`cli.ts`) passes them, and nothing below it names the app.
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
}

/** The environment variables the CLI reads, under the app's prefix. */
export interface CliEnvNames {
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
