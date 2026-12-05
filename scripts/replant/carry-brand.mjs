/**
 * The replant's brand carry. A 0.x app kept its brand in kit files; 1.0 keeps it in the app's own:
 *
 * | 0.x (the kit's files, edited)                      | 1.0 (the app's files)                     |
 * |----------------------------------------------------|-------------------------------------------|
 * | `ui/hooks/useAppInfo.ts` `APP_NAME`                | `src/brand.ts` `name`                     |
 * | `ui/lib/login-panel.ts` `LOGIN_PANEL.tagline`      | `src/brand.ts` `tagline`                  |
 * | `ui/lib/login-panel.ts` `LOGIN_PANEL.art`          | `ui/brand/index.ts` `loginPanelArt`       |
 * | `ui/lib/dev-accounts.ts` the global admin's domain | `src/brand.ts` `devAccountDomain`         |
 * | `ui/components/shared/LogoMark.tsx` `BundledMark`  | `ui/brand/BrandMark.tsx` `BrandMark`      |
 * | `ui/components/LoginArt.tsx` `LoginArt`            | `ui/brand/LoginArt.tsx` `LoginArt`        |
 * | `ui/index.css` `.login-art*` rules                 | `ui/index.css` `.login-art*` rules        |
 * | `ui/public/logo.svg`, `favicon.svg`                | the same paths                            |
 *
 * Every value is read by PARSING the file (`oxc-parser`), never by a regex. When the app edited a
 * file beyond the value (a dev account added, the mark's wrapper changed), the value is carried and
 * the rest of the edit is an item with its diff. `slug` is the rename's and is only checked.
 * Kit repository only.
 */
import {
  constInit,
  fixThemeNames,
  functionDecl,
  jsString,
  leftover,
  masked,
  mergeCss,
  normWs,
  parseTs,
  propsOf,
  sameText,
  splice,
  stringOf,
  unifiedDiff,
  unwrap,
} from './carry-lib.mjs'

const UI = 'apps/web/src/ui'
export const OLD = Object.freeze({
  appInfo: `${UI}/hooks/useAppInfo.ts`,
  loginPanel: `${UI}/lib/login-panel.ts`,
  devAccounts: `${UI}/lib/dev-accounts.ts`,
  logoMark: `${UI}/components/shared/LogoMark.tsx`,
  loginArt: `${UI}/components/LoginArt.tsx`,
  indexCss: `${UI}/index.css`,
})
export const NEW = Object.freeze({
  brand: 'apps/web/src/brand.ts',
  brandIndex: `${UI}/brand/index.ts`,
  brandMark: `${UI}/brand/BrandMark.tsx`,
  loginArt: `${UI}/brand/LoginArt.tsx`,
  indexCss: `${UI}/index.css`,
  themeCss: `${UI}/theme.css`,
})
export const PUBLIC = Object.freeze([`${UI}/public/logo.svg`, `${UI}/public/favicon.svg`])
/** Where the rest of each 0.x brand file's code is in 1.0. */
const REST = Object.freeze({
  appInfo: 'in kit-ui (`src/hooks/useAppInfo.ts`)',
  loginPanel: 'gone (its values are `src/brand.ts` and `ui/brand/index.ts`)',
  devAccounts: 'in kit-ui (`src/components/identity/dev-accounts.ts`)',
  logoMark:
    'in kit-ui (`src/components/shared/LogoMark.tsx`); the drawing is `ui/brand/BrandMark.tsx`',
  loginArt: 'the scaffold’s `ui/brand/LoginArt.tsx`',
})

/** The value nodes a 0.x brand file holds: `{ values, nodes }` (nodes: the literals). */
export function brandValues(kind, file, text) {
  if (text === null || text === undefined) return { values: {}, nodes: [] }
  const program = parseTs(file, text)
  if (kind === 'appInfo') {
    const init = unwrap(constInit(program, 'APP_NAME'))
    const name = stringOf(init)
    return name === undefined ? { values: {}, nodes: [] } : { values: { name }, nodes: [init] }
  }
  if (kind === 'loginPanel') {
    const props = propsOf(constInit(program, 'LOGIN_PANEL'))
    const values = {}
    const nodes = []
    for (const [k, as] of [
      ['tagline', 'tagline'],
      ['art', 'loginPanelArt'],
    ]) {
      const v = stringOf(props[k]?.value)
      if (v !== undefined) {
        values[as] = v
        nodes.push(props[k].value)
      }
    }
    return { values, nodes }
  }
  if (kind === 'devAccounts') {
    const list = unwrap(constInit(program, 'DEV_ACCOUNTS'))
    for (const el of list?.elements ?? []) {
      const props = propsOf(el)
      const admin = props.isGlobalAdmin?.value
      const email = stringOf(props.email?.value)
      if (admin?.type === 'Literal' && admin.value === true && email?.includes('@')) {
        return { values: { devAccountDomain: email.split('@')[1] }, nodes: [props.email.value] }
      }
    }
  }
  return { values: {}, nodes: [] }
}

/** `text` with the string properties of the object `constName` set to `values` where they differ. */
export function setObjectStrings(file, text, constName, values) {
  const props = propsOf(constInit(parseTs(file, text), constName))
  const edits = []
  const missing = []
  for (const [k, v] of Object.entries(values)) {
    const node = props[k]?.value
    if (!node || stringOf(node) === undefined) {
      missing.push(k)
      continue
    }
    if (stringOf(node) !== v) edits.push([node.start, node.end, jsString(v)])
  }
  return { text: splice(text, edits), changed: edits.length, missing }
}

/**
 * The whole brand carry, pure: `old` and `pin` hold the 0.x files' texts (the app's, the kit's at
 * the pin in the app's names), `now` the 1.0 files' texts, `slug` the app's. `{ files, values,
 * leftovers, notes }`, `files` the 1.0 paths to write.
 */
export function carryBrand({ old, pin, now, slug }) {
  const files = {}
  const leftovers = []
  const notes = []
  const values = {}
  const residual = (kind, nodesOld, nodesPin) => {
    const path = OLD[kind]
    if (sameText(masked(old[kind], nodesOld), masked(pin[kind], nodesPin))) return
    leftovers.push(
      leftover(
        `beyond:${kind}`,
        path,
        `${path}: the app edited it beyond its brand value${nodesOld.length ? ' (the value is carried)' : ''}; in 1.0 the file is ${REST[kind]}, so the rest is an item (a seam, or an edit to the package file)`,
        unifiedDiff(pin[kind], old[kind], {
          from: `the kit at the pin: ${path}`,
          to: `the app: ${path}`,
        })
      )
    )
  }
  for (const kind of ['appInfo', 'loginPanel', 'devAccounts']) {
    if (old[kind] === null || old[kind] === undefined) continue
    const o = brandValues(kind, OLD[kind], old[kind])
    const p = brandValues(kind, OLD[kind], pin[kind])
    Object.assign(values, o.values)
    if (pin[kind] !== null && pin[kind] !== undefined) residual(kind, o.nodes, p.nodes)
  }
  // src/brand.ts
  if (now.brand !== null && now.brand !== undefined) {
    const { loginPanelArt: _art, ...brandStrings } = values
    const r = setObjectStrings(NEW.brand, now.brand, 'BRAND', brandStrings)
    if (r.changed) files[NEW.brand] = r.text
    for (const k of r.missing) {
      leftovers.push(
        leftover(
          `missing:${k}`,
          NEW.brand,
          `${NEW.brand} has no \`${k}\` string to set: set it to ${JSON.stringify(values[k])} by hand`
        )
      )
    }
    const planted = stringOf(propsOf(constInit(parseTs(NEW.brand, now.brand), 'BRAND')).slug?.value)
    if (planted !== slug) {
      leftovers.push(
        leftover(
          'slug',
          NEW.brand,
          `${NEW.brand} \`slug\` is ${JSON.stringify(planted)}, not the app's ${JSON.stringify(slug)}: the jobs queue and the API-key prefix derive from it`
        )
      )
    }
  }
  // ui/brand/index.ts: the sign-in panel's layout
  if (values.loginPanelArt !== undefined && now.brandIndex) {
    const r = setObjectStrings(NEW.brandIndex, now.brandIndex, 'brand', {
      loginPanelArt: values.loginPanelArt,
    })
    if (r.changed) files[NEW.brandIndex] = r.text
    if (r.missing.length)
      leftovers.push(
        leftover(
          'loginPanelArt',
          NEW.brandIndex,
          `set \`loginPanelArt: ${jsString(values.loginPanelArt)}\` in ${NEW.brandIndex}`
        )
      )
  }
  // The drawn mark
  if (old.logoMark && pin.logoMark && !sameText(old.logoMark, pin.logoMark) && now.brandMark) {
    const o = functionDecl(parseTs(OLD.logoMark, old.logoMark), 'BundledMark')
    const p = functionDecl(parseTs(OLD.logoMark, pin.logoMark), 'BundledMark')
    const n = functionDecl(parseTs(NEW.brandMark, now.brandMark), 'BrandMark')
    if (o && p && n) {
      const oBody = old.logoMark.slice(o.decl.body.start, o.decl.body.end)
      const pBody = pin.logoMark.slice(p.decl.body.start, p.decl.body.end)
      if (normWs(oBody) !== normWs(pBody)) {
        files[NEW.brandMark] = splice(now.brandMark, [[n.decl.body.start, n.decl.body.end, oBody]])
        notes.push(`the mark: ${OLD.logoMark} BundledMark → ${NEW.brandMark}`)
      }
      residual('logoMark', [o.decl.body], [p.decl.body])
    } else residual('logoMark', [], [])
  }
  // The sign-in panel's drawing
  if (old.loginArt && pin.loginArt && !sameText(old.loginArt, pin.loginArt) && now.loginArt) {
    const o = functionDecl(parseTs(OLD.loginArt, old.loginArt), 'LoginArt')
    const p = functionDecl(parseTs(OLD.loginArt, pin.loginArt), 'LoginArt')
    const n = functionDecl(parseTs(NEW.loginArt, now.loginArt), 'LoginArt')
    if (o && p && n) {
      files[NEW.loginArt] = splice(now.loginArt, [
        [n.stmt.start, n.stmt.end, old.loginArt.slice(o.stmt.start, o.stmt.end)],
      ])
      notes.push(`the sign-in drawing: ${OLD.loginArt} → ${NEW.loginArt}`)
      residual('loginArt', [o.stmt], [p.stmt])
    } else residual('loginArt', [], [])
  }
  // The `.login-art*` rules the drawing is coloured by
  if (old.indexCss && pin.indexCss && now.indexCss) {
    const r = mergeCss({
      base: fixThemeNames(pin.indexCss, slug),
      ours: fixThemeNames(old.indexCss, slug),
      targets: { [NEW.indexCss]: now.indexCss },
      appendTo: NEW.indexCss,
      filter: key => /(^|[\s>,])\.login-art/.test(key),
    })
    Object.assign(files, r.texts)
    if (r.applied.length) notes.push(`the drawing's rules: ${r.applied.join('; ')}`)
    for (const l of r.leftovers) {
      leftovers.push(
        leftover(
          `css:${l.key}`,
          OLD.indexCss,
          `${l.key}: the app's change to it could not be placed in ${NEW.indexCss}`,
          JSON.stringify(l, null, 2)
        )
      )
    }
  }
  return { files, values, leftovers, notes }
}

/**
 * The app's name where a 0.x copy also kept it: the config default and the tomls' `APP_NAME`
 * (`[{ where, name }]`). 1.0 keeps one name, so a disagreement is the owner's.
 */
function nameSources(old) {
  const out = []
  const config = old('apps/web/src/config.ts')
  const m = config?.match(/APP_NAME:\s*z\.string\(\)[^\n]*?\.default\((['"])(.*?)\1\)/)
  if (m) out.push({ where: 'apps/web/src/config.ts', name: m[2] })
  for (const file of ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']) {
    const t = old(file)
    const v = t?.match(/^APP_NAME\s*=\s*"([^"]*)"/m)
    if (v) out.push({ where: file, name: v[1] })
  }
  return out
}

export const seam = {
  id: 'brand',
  title: 'the brand: src/brand.ts and ui/brand/ from the app’s values',
  run(ctx) {
    const pick = (reader, paths) =>
      Object.fromEntries(Object.entries(paths).map(([k, p]) => [k, reader(p)]))
    const r = carryBrand({
      old: pick(ctx.old, OLD),
      pin: pick(ctx.pin, OLD),
      now: pick(ctx.now, NEW),
      slug: ctx.names.slug,
    })
    const writes = Object.entries(r.files).map(([path, text]) => ({ path, text }))
    const notes = [...r.notes]
    const shown = Object.entries(r.values).map(([k, v]) => `${k} ${JSON.stringify(v)}`)
    if (shown.length) notes.unshift(`values: ${shown.join(', ')}`)
    for (const p of PUBLIC) {
      const o = ctx.oldBytes(p)
      if (!o) continue
      const kit = ctx.pin(p)
      if (kit !== null && sameText(o.toString('utf8'), kit)) continue
      const n = ctx.nowBytes(p)
      if (n && Buffer.compare(n, o) === 0) continue
      writes.push({ path: p, bytes: o })
      notes.push(`${p}: the app's own`)
    }
    const names = nameSources(ctx.old)
    if (r.values.name !== undefined) names.unshift({ where: OLD.appInfo, name: r.values.name })
    if (new Set(names.map(n => n.name)).size > 1) {
      r.leftovers.push(
        leftover(
          'name-sources',
          names.map(n => n.where),
          `the app's name differs between its 0.x sources (${names.map(n => `${n.where}: ${JSON.stringify(n.name)}`).join('; ')}); 1.0 has one, \`BRAND.name\` in ${NEW.brand} (set to ${JSON.stringify(r.values.name)}), which the tomls' APP_NAME overrides when deployed: make them one`
        )
      )
    }
    // 1.0's scaffold tests read the name and the tagline from `BRAND` (`@/brand`), so a carried
    // value moves with them. The sign-in art is the one they still pin: "a deployment that sets
    // nothing" expects the bundled drawing, which a carried `loginPanelArt` replaces.
    const pinnedArt = brandValues('loginPanel', OLD.loginPanel, ctx.pin(OLD.loginPanel)).values
      .loginPanelArt
    if (r.values.loginPanelArt !== undefined && r.values.loginPanelArt !== pinnedArt) {
      const tests = ctx
        .nowPaths()
        .filter(p => /(^|\/)tests\/.*\.test\.tsx?$/.test(p) && !/^packages\//.test(p))
        .filter(p => /data-art|loginPanelArt/.test(ctx.now(p) ?? ''))
        .sort()
      if (tests.length) {
        r.leftovers.push(
          leftover(
            'tests',
            tests,
            `the sign-in art is now the app's ${JSON.stringify(r.values.loginPanelArt)}; 1.0's scaffold tests may pin the bundled ${JSON.stringify(pinnedArt)} where no deployment var sets one: update those pins to the app's art (${tests.join(', ')})`
          )
        )
      }
    }
    // An edit beyond the brand value is the inventory's edited file too: the leftover stands for
    // that item (intake takes no second one), so the work is done and closed once.
    for (const l of r.leftovers) {
      if (!l.key.startsWith('beyond:') || l.inventory) continue
      const f = ctx.inventory?.files?.find(x => x.path === l.paths[0])
      if (f?.class === 'edited') l.inventory = f.id
    }
    const covers = ctx
      .carryIds('brand')
      .filter(id => !r.leftovers.some(l => l.paths.includes(ctx.pathOfId(id))))
    return { writes, leftovers: r.leftovers, notes, covers }
  },
}
