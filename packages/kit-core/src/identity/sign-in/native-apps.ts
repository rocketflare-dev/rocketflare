/**
 * Which native apps may sign in through the browser: the units' `nativeSignIn`. The list is the
 * allowlist of redirect URIs, so a request matches one character for character (a loopback one,
 * except its port), and `assertNativeSignInApps` refuses a declaration that would make the match
 * unsafe, when the app is built.
 */
import type { CoreConfig } from '../../config'
import { isGiven } from '../../config/build'
import type { CoreUnit } from '../../units/units'

/** One phone or desktop app a unit declares. */
export interface NativeSignInApp {
  /** What the page that asks the person calls it. */
  readonly name: string
  /**
   * An https app link, a scheme of the app's own (`acme://auth`), or `http://127.0.0.1/<path>` or
   * `http://[::1]/<path>`, written with no port and matched with any. No query, fragment or user.
   *
   * Only an https app link proves which app is asking: any app on the device can claim a scheme or
   * listen on a port, start a sign-in under this name and receive the code. Prefer an app link on a
   * phone, and declare loopback only for a real desktop app.
   */
  readonly redirectUri: string
  /** Counts only where `APP_ENV` is set to `development`. */
  readonly developmentOnly?: boolean
}

/** A declared app, and the unit whose switch governs it. */
export interface DeclaredNativeApp extends NativeSignInApp {
  readonly unitId: string
}

const NAME_MAX = 60
const LOOPBACK = /^(http:\/\/(?:127\.0\.0\.1|\[::1\]))(\/.*)$/
const OWN_SCHEME = /^[a-z][a-z0-9+.-]*:\/\/[a-z0-9][a-z0-9.-]*(\/[A-Za-z0-9._~/-]*)?$/

/** Schemes that run code, open a file or belong to the system or another program. */
const REFUSED_SCHEMES = new Set(
  (
    'about android-app blob chrome chrome-extension content data facetime file filesystem ftp ftps ' +
    'googlechrome googlechromes http intent itms itms-apps itms-services jar javascript ldap mailto ' +
    'market moz-extension ms-appinstaller ms-settings nfs res resource safari-web-extension sftp ' +
    'shortcuts smb sms ssh tel telnet vbscript view-source webcal ws wss x-safari-http x-safari-https'
  ).split(' ')
)

/** Why a redirect URI may not be declared, or null. */
function redirectProblem(uri: string): string | null {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return 'is not a URL'
  }
  if (/[\s\\*@?#]/.test(uri)) return 'holds a space, a backslash, or one of * @ ? #'
  if (url.href !== uri) return `is not in its normal form, ${url.href}`
  if (url.protocol === 'https:') return null
  if (LOOPBACK.test(uri)) return null
  if (url.protocol === 'http:') {
    return 'is http, which only http://127.0.0.1/<path> and http://[::1]/<path>, with no port, may be'
  }
  if (REFUSED_SCHEMES.has(url.protocol.slice(0, -1))) return `uses the scheme ${url.protocol}`
  return OWN_SCHEME.test(uri) ? null : 'is not <scheme>://<name>, in lower case'
}

function nameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || name.trim() === '') return 'has no name'
  if (name.length > NAME_MAX) return `has a name longer than ${NAME_MAX} characters`
  return /\p{C}/u.test(name) ? 'has a control or invisible character in its name' : null
}

/** Throw, naming the unit, for a declaration that is malformed, unsafe or made twice. */
export function assertNativeSignInApps(units: readonly CoreUnit[]): void {
  const seen = new Map<string, string>()
  const problems: string[] = []
  for (const { id, nativeSignIn } of units) {
    for (const app of nativeSignIn ?? []) {
      const uri = String(app.redirectUri)
      const problem = nameProblem(app.name) ?? redirectProblem(uri)
      const other = seen.get(uri)
      if (problem) problems.push(`the unit '${id}': ${JSON.stringify(uri)} ${problem}`)
      else if (other) problems.push(`the unit '${id}': '${other}' declares ${uri} too`)
      seen.set(uri, id)
    }
  }
  if (problems.length > 0) throw new Error(`nativeSignIn refused:\n  ${problems.join('\n  ')}`)
}

const checked = new WeakSet<object>()

/** The apps that may sign in on this deployment. */
export function nativeSignInApps(
  units: readonly CoreUnit[],
  cfg: Pick<CoreConfig, 'APP_ENV'>
): DeclaredNativeApp[] {
  if (!checked.has(units)) {
    assertNativeSignInApps(units)
    checked.add(units)
  }
  // `APP_ENV` reads `development` when it is missing: a deployment that lost it gets no such app.
  const development = cfg.APP_ENV === 'development' && isGiven(cfg, 'APP_ENV')
  return units.flatMap(({ id, nativeSignIn }) =>
    (nativeSignIn ?? [])
      .filter(app => development || !app.developmentOnly)
      .map(app => ({ ...app, unitId: id }))
  )
}

/**
 * Whether `requested` is the declared redirect. Compared as text: parsing first would take a URL
 * that merely reads the same (another case, a user before the host) for the declared one.
 */
export function redirectMatches(declared: string, requested: string): boolean {
  const loopback = LOOPBACK.exec(declared)
  if (!loopback) return requested === declared
  const [, host, path] = loopback
  if (!requested.startsWith(`${host}:`)) return false
  const [, port, rest] = /^([1-9]\d{0,4})(\/.*)$/.exec(requested.slice(`${host}:`.length)) ?? []
  return rest === path && Number(port) <= 65535
}
