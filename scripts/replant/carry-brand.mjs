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
 * the rest of the edit is an item with its diff. `slug` is the rename's and is only checked. A
 * carried mark takes the app's own doc comment, or, when the app kept the kit's, a neutral one:
 * 1.0's describes the kit's rocket.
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
  TOML,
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
  devAccounts:
    'in kit-ui (`src/components/identity/dev-accounts.ts`); an account the app added for its own role is `devAccountsExtra` in `src/brand.ts`',
  logoMark:
    'in kit-ui (`src/components/shared/LogoMark.tsx`); the drawing is `ui/brand/BrandMark.tsx`',
  loginArt: 'the scaffold’s `ui/brand/LoginArt.tsx`',
})

// ------------------------------------------------------------ what a carried drawing uses

/** The top-level names of a program: `name → { stmt, kind: 'import' | 'decl', source? }`. */
function moduleScope(program) {
  const out = new Map()
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const s of stmt.specifiers ?? []) {
        out.set(s.local.name, { stmt, kind: 'import', source: stmt.source.value, spec: s })
      }
      continue
    }
    const decl =
      stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportDefaultDeclaration'
        ? stmt.declaration
        : stmt
    if (!decl) continue
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        for (const n of bindingNames(d.id)) out.set(n, { stmt, kind: 'decl' })
      }
    } else if (decl.id?.name) out.set(decl.id.name, { stmt, kind: 'decl' })
  }
  return out
}

/** The names a binding pattern declares. */
function bindingNames(id) {
  if (!id) return []
  if (id.type === 'Identifier') return [id.name]
  if (id.type === 'ObjectPattern')
    return id.properties.flatMap(p => bindingNames(p.type === 'RestElement' ? p.argument : p.value))
  if (id.type === 'ArrayPattern') return id.elements.flatMap(e => bindingNames(e))
  if (id.type === 'RestElement') return bindingNames(id.argument)
  if (id.type === 'AssignmentPattern') return bindingNames(id.left)
  return []
}

/**
 * The identifiers `node` reads, by name: every `Identifier` and `JSXIdentifier` except a member's
 * non-computed property, an object literal's non-computed key and a JSX attribute's name. Names
 * the node declares itself are not removed: the caller asks only about module-scope names.
 */
function referencedNames(node) {
  const out = new Set()
  const visit = (n, skip) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      for (const x of n) visit(x, false)
      return
    }
    if ((n.type === 'Identifier' || n.type === 'JSXIdentifier') && !skip) out.add(n.name)
    for (const [k, v] of Object.entries(n)) {
      if (k === 'type' || k === 'start' || k === 'end' || !v || typeof v !== 'object') continue
      const keyLike =
        (n.type === 'MemberExpression' && k === 'property' && !n.computed) ||
        (n.type === 'JSXMemberExpression' && k === 'property') ||
        ((n.type === 'Property' || n.type === 'PropertyDefinition') &&
          k === 'key' &&
          !n.computed) ||
        (n.type === 'JSXAttribute' && k === 'name')
      visit(v, keyLike)
    }
  }
  visit(node, false)
  return out
}

/**
 * What a function carried from a 0.x file (`node`, of `oldText`) needs from that file's module
 * scope that the 1.0 file (`newProgram`) lacks: `{ imports, decls, unplaced }`. `imports` are the
 * old import specifiers from a package (`react`'s `useId`); `decls` the top-level statements it
 * reads (`const FEATHER = …`), with theirs, in source order; `unplaced` the names neither can
 * bring (an import by a relative or `@/` path, which may not resolve from the new place).
 */
function scopeNeeds(oldProgram, node, newProgram, own) {
  const old = moduleScope(oldProgram)
  const have = moduleScope(newProgram)
  const imports = []
  const decls = new Set()
  const unplaced = []
  const seen = new Set([own])
  const need = n => {
    for (const name of referencedNames(n)) {
      if (seen.has(name)) continue
      seen.add(name)
      const at = old.get(name)
      if (!at || have.has(name)) continue
      if (at.kind === 'import') {
        if (/^(\.|@\/|~\/)/.test(at.source)) unplaced.push(name)
        else imports.push(at)
        continue
      }
      if (!decls.has(at.stmt)) {
        decls.add(at.stmt)
        need(at.stmt)
      }
    }
  }
  need(node)
  const ordered = [...decls].sort((a, b) => a.start - b.start)
  return { imports, decls: ordered, unplaced }
}

/**
 * The comment heading the statement at `at` in `text`, with only white space between: a doc or
 * block comment, or a run of line comments; null when there is none.
 */
function leadingComment(text, at) {
  const doc = docCommentBefore(text, at)
  if (doc) return doc.text
  const head = text.slice(0, at)
  const open = head.lastIndexOf('/*')
  if (open >= 0 && /^\/\*(?:(?!\*\/)[\s\S])*\*\/\s*$/.test(head.slice(open)))
    return head.slice(open).trimEnd()
  const lines = text.slice(0, at).split('\n')
  if (lines.at(-1).trim() === '') lines.pop()
  const run = []
  while (lines.length && /^\s*\/\/(?!\/)/.test(lines.at(-1))) run.unshift(lines.pop().trim())
  return run.length ? run.join('\n') : null
}

/** One import specifier as source text (`useId`, `type X`, `default as Y` → its local forms). */
function specifierText(oldText, at) {
  return oldText.slice(at.spec.start, at.spec.end)
}

/**
 * `newText` with `body` spliced over `[start, end]` and what it needs from the old module brought
 * along (`scopeNeeds`): the package imports joined to the 1.0 file's import from the same package,
 * or added after its last import; the declarations placed before `before` (the target function's
 * statement), `export` dropped. Null, with the names, when one cannot be brought.
 */
function spliceWithScope({
  oldText,
  oldProgram,
  node,
  own,
  newText,
  newProgram,
  range,
  before,
  body,
  extra = [],
}) {
  const needs = scopeNeeds(oldProgram, node, newProgram, own)
  if (needs.unplaced.length) return { text: null, unplaced: needs.unplaced }
  const edits = [[range[0], range[1], body], ...extra]
  const importsBySource = new Map()
  for (const at of needs.imports) {
    // A default or namespace import keeps its own statement form.
    const named = at.spec.type === 'ImportSpecifier'
    const key = named ? at.source : `${at.source}\0${at.spec.local.name}`
    if (!importsBySource.has(key)) importsBySource.set(key, { at, names: [] })
    importsBySource.get(key).names.push(at)
  }
  const newImports = newProgram.body.filter(s => s.type === 'ImportDeclaration')
  const added = []
  for (const { at, names } of importsBySource.values()) {
    const named = at.spec.type === 'ImportSpecifier'
    const into = named
      ? newImports.find(
          s =>
            s.source.value === at.source &&
            s.importKind !== 'type' &&
            s.specifiers.some(x => x.type === 'ImportSpecifier')
        )
      : null
    const texts = names.map(
      a =>
        `${at.stmt.importKind === 'type' && a.spec.importKind !== 'type' ? 'type ' : ''}${specifierText(oldText, a)}`
    )
    if (into) {
      const last = into.specifiers.filter(x => x.type === 'ImportSpecifier').at(-1)
      edits.push([last.end, last.end, `, ${texts.join(', ')}`])
    } else if (named) {
      added.push(
        `import { ${texts.join(', ')} } from ${JSON.stringify(at.source).replaceAll('"', "'")}\n`
      )
    } else {
      added.push(`${oldText.slice(at.stmt.start, at.stmt.end)}\n`)
    }
  }
  // Each declaration with the comment that heads it in the old file.
  const decls = needs.decls
    .map(st => {
      const head = leadingComment(oldText, st.start)
      return `${head ? `${head}\n` : ''}${oldText.slice(st.start, st.end).replace(/^export\s+(default\s+)?/, '')}`
    })
    .join('\n\n')
  const after = newImports.at(-1)?.end ?? 0
  // The declarations go below every import: at `before`, unless that is the top of a file with
  // no import (its first comment), where the imports this splice adds go first.
  if (!after && !before && added.length && decls) {
    edits.push([0, 0, `${added.join('')}\n${decls}\n\n`])
  } else {
    if (added.length) {
      edits.push([
        after,
        after,
        `${after ? '\n' : ''}${added.join('')}`.replace(/\n$/, after ? '' : '\n\n'),
      ])
    }
    if (decls) edits.push([Math.max(before, after), Math.max(before, after), `${decls}\n\n`])
  }
  return { text: splice(newText, edits), unplaced: [] }
}

/**
 * The doc comment (`/** … *\/`) right before `at` in `text`, with only white space between:
 * `{ start, end, text }`, or null.
 */
export function docCommentBefore(text, at) {
  const head = text.slice(0, at)
  const start = head.lastIndexOf('/**')
  if (start < 0) return null
  const m = /^\/\*\*[\s\S]*?\*\/(?=\s*$)/.exec(head.slice(start))
  if (!m || m[0].length !== head.slice(start).trimEnd().length) return null
  return { start, end: start + m[0].length, text: m[0] }
}

/**
 * The doc comment the carried mark gets in place of 1.0's, which describes the kit's own drawing:
 * the app's comment on its 0.x mark when it wrote one, else this, which says only what holds for
 * any mark.
 */
export const NEUTRAL_MARK_COMMENT = `/**
 * The app's mark (\`brand.Mark\`, \`./index.ts\`), inlined so it needs no request and scaled by
 * \`className\`. The kit's \`LogoMark\` draws it wherever the app's logo goes (the side nav, the
 * sign-in card), unless the deployment sets \`APP_LOGO_URL\`.
 */`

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

/** The arts kit-ui's sign-in panel draws (`LoginPanelArt`, kit-contracts `branding.ts`). */
const PANEL_ARTS = new Set(['rocket', 'type', 'none'])
/** The app's production toml: what it deployed. */
export const APP_TOML = 'apps/web/wrangler.toml'

/**
 * The sign-in panel's values a 0.x app set in its toml `[vars]` (`APP_TAGLINE`, `LOGIN_PANEL_ART`):
 * `{ tagline?, loginPanelArt? }`. They are what the app showed once `/api/health` answered, where
 * its 0.x code often kept the kit's defaults; 1.x reads the brand files before then, so the carry
 * prefers them. Only a var the app changed counts: `pinToml` is the kit's toml at the pin (in the
 * app's names), which ships both vars at the kit's defaults. A blank var, an art the kit does not
 * draw, or a toml that does not parse is none.
 */
export function brandVars(tomlText, pinToml = null) {
  const read = text => {
    if (!text) return {}
    let vars
    try {
      vars = TOML.parse(text).vars ?? {}
    } catch {
      return {}
    }
    const out = {}
    if (typeof vars.APP_TAGLINE === 'string' && vars.APP_TAGLINE.trim())
      out.tagline = vars.APP_TAGLINE
    if (typeof vars.LOGIN_PANEL_ART === 'string' && PANEL_ARTS.has(vars.LOGIN_PANEL_ART))
      out.loginPanelArt = vars.LOGIN_PANEL_ART
    return out
  }
  const kit = read(pinToml)
  return Object.fromEntries(Object.entries(read(tomlText)).filter(([k, v]) => kit[k] !== v))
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

/** The item for a drawing left uncarried: it reads names its 1.0 file cannot be given. */
function unplacedLeftover(kind, from, to, names) {
  return leftover(
    `scope:${kind}`,
    [from, to],
    `${from}: the app's drawing reads ${names.map(n => `\`${n}\``).join(', ')}, imported by a path that may not resolve from ${to}: not carried (the kit's stays); carry it by hand with what it needs`
  )
}

/**
 * The whole brand carry, pure: `old` and `pin` hold the 0.x files' texts (the app's, the kit's at
 * the pin in the app's names), `now` the 1.0 files' texts, `slug` the app's, `vars` the toml's
 * (`brandVars`), which win. `{ files, values, leftovers, notes }`, `files` the 1.0 paths to write.
 */
export function carryBrand({ old, pin, now, slug, vars = {} }) {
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
        `${path}: the app edited it beyond its brand value${nodesOld.length ? ' (the value is carried)' : ''}; in 1.x the file is ${REST[kind]}, so the rest is an item (a seam, or an edit to the package file)`,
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
  // The deployment's own values win over the code's (often still the kit's defaults).
  const fromVars = Object.entries(vars).filter(([k, v]) => v !== undefined && values[k] !== v)
  for (const [k, v] of fromVars) values[k] = v
  if (fromVars.length)
    notes.push(
      `${fromVars.map(([k]) => k).join(', ')} from the tomls' [vars] (${APP_TOML}), what the app showed once deployed`
    )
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
      // The doc comment: 1.0's describes the kit's drawing. The app's own goes in its place, or,
      // when the app kept the kit's (or wrote none), one that says only what holds for any mark.
      const oDoc = docCommentBefore(old.logoMark, o.stmt.start)
      const pDoc = docCommentBefore(pin.logoMark, p.stmt.start)
      const nDoc = docCommentBefore(now.brandMark, n.stmt.start)
      const ownDoc = oDoc && (!pDoc || normWs(oDoc.text) !== normWs(pDoc.text)) ? oDoc.text : null
      const doc = ownDoc ?? NEUTRAL_MARK_COMMENT
      let docCarried = false
      if (normWs(oBody) !== normWs(pBody)) {
        const r = spliceWithScope({
          oldText: old.logoMark,
          oldProgram: parseTs(OLD.logoMark, old.logoMark),
          node: o.decl,
          own: 'BundledMark',
          newText: now.brandMark,
          newProgram: parseTs(NEW.brandMark, now.brandMark),
          range: [n.decl.body.start, n.decl.body.end],
          // Declarations the mark reads go above its comment, which stays on the function.
          before: nDoc ? nDoc.start : n.stmt.start,
          body: oBody,
          extra: nDoc
            ? [[nDoc.start, nDoc.end, doc]]
            : ownDoc
              ? [[n.stmt.start, n.stmt.start, `${ownDoc}\n`]]
              : [],
        })
        if (r.text !== null) {
          files[NEW.brandMark] = r.text
          docCarried = Boolean(ownDoc)
          notes.push(`the mark: ${OLD.logoMark} BundledMark → ${NEW.brandMark}`)
        } else {
          leftovers.push(unplacedLeftover('logoMark', OLD.logoMark, NEW.brandMark, r.unplaced))
        }
      }
      // The app's comment, carried with its drawing, is no item.
      residual(
        'logoMark',
        [o.decl.body, docCarried ? oDoc : null],
        [p.decl.body, docCarried ? pDoc : null]
      )
    } else residual('logoMark', [], [])
  }
  // The sign-in panel's drawing
  if (old.loginArt && pin.loginArt && !sameText(old.loginArt, pin.loginArt) && now.loginArt) {
    const o = functionDecl(parseTs(OLD.loginArt, old.loginArt), 'LoginArt')
    const p = functionDecl(parseTs(OLD.loginArt, pin.loginArt), 'LoginArt')
    const n = functionDecl(parseTs(NEW.loginArt, now.loginArt), 'LoginArt')
    if (o && p && n) {
      const r = spliceWithScope({
        oldText: old.loginArt,
        oldProgram: parseTs(OLD.loginArt, old.loginArt),
        node: o.stmt,
        own: 'LoginArt',
        newText: now.loginArt,
        newProgram: parseTs(NEW.loginArt, now.loginArt),
        range: [n.stmt.start, n.stmt.end],
        before: n.stmt.start,
        body: old.loginArt.slice(o.stmt.start, o.stmt.end),
      })
      if (r.text !== null) {
        files[NEW.loginArt] = r.text
        notes.push(`the sign-in drawing: ${OLD.loginArt} → ${NEW.loginArt}`)
      } else {
        leftovers.push(unplacedLeftover('loginArt', OLD.loginArt, NEW.loginArt, r.unplaced))
      }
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
      vars: brandVars(ctx.old(APP_TOML), ctx.pin(APP_TOML)),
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
          `the app's name differs between its 0.x sources (${names.map(n => `${n.where}: ${JSON.stringify(n.name)}`).join('; ')}); 1.x has one, \`BRAND.name\` in ${NEW.brand} (set to ${JSON.stringify(r.values.name)}), which the tomls' APP_NAME overrides when deployed: make them one`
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
            `the sign-in art is now the app's ${JSON.stringify(r.values.loginPanelArt)}; 1.x's scaffold tests may pin the bundled ${JSON.stringify(pinnedArt)} where no deployment var sets one: update those pins to the app's art (${tests.join(', ')})`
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
