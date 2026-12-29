/**
 * Where the deployed database lives (`src/provision/database-host.ts`): the choice, the driver it
 * implies, and what a person's own connection string and server must offer.
 */
import { describe, expect, it } from 'vitest'
import { requiredTokens } from '../../src/provision/config'
import {
  chooseDatabaseHost,
  databaseProblems,
  driverForHost,
  parseDatabaseHost,
  readDirectUrl,
  sameDatabase,
} from '../../src/provision/database-host'

const NOTHING = { neonProject: false, urlSet: false, hyperdrive: false }
const PASSWORD = 'fakefakefake'
const url = (host: string, rest = '/app?sslmode=require', user = 'postgres') =>
  `postgresql://${user}:${PASSWORD}@${host}${rest}`

describe('chooseDatabaseHost', () => {
  it('is Neon for a fresh copy, and the flag or the last answer otherwise', () => {
    expect(chooseDatabaseHost(NOTHING)).toBe('neon')
    expect(chooseDatabaseHost({ ...NOTHING, cached: 'url' })).toBe('url')
    expect(chooseDatabaseHost({ ...NOTHING, cached: 'url', flag: 'neon' })).toBe('neon')
  })

  it('reads an app provisioned before the host was recorded', () => {
    expect(chooseDatabaseHost({ ...NOTHING, neonProject: true, hyperdrive: true })).toBe('neon')
    expect(chooseDatabaseHost({ ...NOTHING, urlSet: true, hyperdrive: true })).toBe('url')
  })

  it('refuses to guess for an app whose database may be elsewhere', () => {
    expect(() => chooseDatabaseHost({ ...NOTHING, hyperdrive: true })).toThrow(/--database/)
    expect(() => chooseDatabaseHost({ ...NOTHING, neonProject: true, urlSet: true })).toThrow(
      /--database/
    )
  })

  it('refuses a host it does not know', () => {
    expect(() => parseDatabaseHost('d1')).toThrow(/--database must be/)
  })
})

describe('driverForHost', () => {
  it('leaves Neon either driver, and gives any other host postgres', () => {
    expect(driverForHost('neon', 'neon')).toBe('neon')
    expect(driverForHost('neon', 'neon', 'postgres')).toBe('postgres')
    expect(driverForHost('url', 'neon')).toBe('postgres')
    expect(() => driverForHost('url', 'postgres', 'neon')).toThrow(/reaches only Neon/)
  })
})

describe('requiredTokens', () => {
  it('asks for a Neon key only on Neon, and only the environments in scope', () => {
    expect(
      requiredTokens({ database: 'neon', envs: ['staging', 'production'], skipEmail: false })
    ).toEqual(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'NEON_API_KEY', 'RESEND_API_KEY'])
    expect(requiredTokens({ database: 'url', envs: ['production'], skipEmail: true })).toEqual([
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
      'PROVISION_DATABASE_URL_PRODUCTION',
    ])
  })
})

describe('readDirectUrl', () => {
  it('keeps the string, less the parameters only libpq understands', () => {
    expect(
      readDirectUrl(
        'X',
        url('db.example.com:5432', '/app?sslmode=verify-full&sslrootcert=system', 'postgres.b1')
      )
    ).toBe(url('db.example.com:5432', '/app?sslmode=verify-full', 'postgres.b1'))
  })

  it.each([
    ['a pooler port', url('db.example.com:6543')],
    ['PgBouncer', url('db.example.com:6432')],
    ["Neon's pooled host", url('ep-x-pooler.eu-west-2.aws.neon.tech')],
    ['no TLS', url('db.example.com', '/app')],
    ['no database', url('db.example.com', '/?sslmode=require')],
    ['another protocol', url('db.example.com').replace('postgresql', 'mysql')],
    ['not a URL', `host=db password=${PASSWORD}`],
  ])('refuses %s, naming the token and never the password', (_, value) => {
    let message = ''
    try {
      readDirectUrl('PROVISION_DATABASE_URL_STAGING', value)
    } catch (err) {
      message = String(err)
    }
    expect(message).toContain('PROVISION_DATABASE_URL_STAGING')
    expect(message).not.toContain(PASSWORD)
  })
})

describe('sameDatabase', () => {
  it('sees one database behind two strings, and two branches behind one host', () => {
    expect(sameDatabase(url('h'), url('h:5432', '/app?sslmode=verify-full', 'other'))).toBe(true)
    expect(sameDatabase(url('h'), url('h', '/staging?sslmode=require'))).toBe(false)
    expect(
      sameDatabase(
        url('h', '/app?sslmode=require', 'postgres.b1'),
        url('h', '/app?sslmode=require', 'postgres.b2')
      )
    ).toBe(false)
  })
})

describe('databaseProblems', () => {
  const fine = { version: 17, extensions: ['vector', 'pg_trgm'], roles: true, create: true }
  it('names everything missing at once', () => {
    expect(databaseProblems(fine)).toEqual([])
    expect(databaseProblems({ ...fine, version: 16 })).toEqual([
      'Postgres 16: the kit needs 17 or later',
    ])
    expect(
      databaseProblems({ version: 14, extensions: ['pg_trgm'], roles: false, create: false })
    ).toHaveLength(4)
  })
})
