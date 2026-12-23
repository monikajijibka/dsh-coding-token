/**
 * triage.mjs - zero-dependency mechanical hints for a C code review.
 *
 *   node triage.mjs <dir-or-file>... [--limit N] [--json] [--ledger <out.json>] [--makefile <path>]
 *
 * Three deterministic candidate lists (NOT findings - verify each):
 *   A. functions declared in a header that no .c/.h defines  (contract gap)
 *   B. g_* globals written from >=2 distinct functions        (shared state / gate candidates)
 *   C. project functions called from >=2 distinct functions   (low-level writer / gate candidates)
 *   D. guard-bypass clues: writer-like callees whose callers mix a wrapper-candidate
 *      (a caller that itself has >=2 callers) with other/direct callers (heuristic)
 *   E. mode-switch cleanup clues: state-reset callees (coast/stop/clear/reset/...) called by
 *      helpers whose names look single-channel / open-loop / mode-switch (heuristic)
 *
 * Reading aid for the guard-bypass pass; it never decides a bug.
 */
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, relative, extname, dirname, sep, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SKIP_DIRS = new Set(['.git', 'node_modules', '.vs', '.idea'])
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'do', 'else', 'return', 'sizeof', '_Alignof', '__alignof__', 'typeof', '__typeof__', '__attribute__', 'defined'])
// Name-based hints only (camelCase and snake_case both tolerated): a callee whose name
// mentions one of these operations is more likely to write hardware/state or gate it.
const WRITER_LIKE_TOKENS = new Set(['write', 'send', 'put', 'tx', 'transmit', 'set', 'clear', 'reset', 'coast', 'stop', 'enable', 'disable', 'start', 'task', 'kick', 'latch', 'update', 'apply'])
function nameTokens(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split('_')
}
function isWriterLike(name) {
  return nameTokens(name).some(t => WRITER_LIKE_TOKENS.has(t))
}
// Heuristic for "state reset" writers (coast/stop/clear/reset/disable/zero/off) and for callers
// whose names look like single-channel or mode-switch helpers (solo/single/manual/mode/open/channel...).
const STATE_RESET_TOKENS = new Set(['coast', 'stop', 'clear', 'reset', 'disable', 'zero', 'off'])
const MODE_HELPER_TOKENS = new Set(['solo', 'single', 'manual', 'mode', 'channel', 'open', 'openloop', 'override', 'direct'])
function isStateResetName(name) {
  return nameTokens(name).some(t => STATE_RESET_TOKENS.has(t))
}
function isModeSwitchName(name) {
  return nameTokens(name).some(t => MODE_HELPER_TOKENS.has(t))
}

function walk(root) {
  const out = []
  let st; try { st = statSync(root) } catch { return out }
  if (st.isFile()) { if (/\.(c|h)$/i.test(root)) out.push(root); return out }
  let ents = []; try { ents = readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const ent of ents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) out.push(...walk(join(root, ent.name))) }
    else if (ent.isFile() && /\.(c|h)$/i.test(ent.name)) out.push(join(root, ent.name))
  }
  return out
}

// v7.23 scope enumeration: list EVERY requested file (not only .c/.h) with a physical
// line count, so files_requested / the per-file coverage manifest are built from the real
// tree (collapsed Inc/Startup included) instead of the expanded .c subset. Excludes VCS/deps.
export function enumerateScope(roots, { exclude = [] } = {}) {
  const skip = new Set([...SKIP_DIRS, ...exclude])
  const out = []
  const visit = (p) => {
    let st; try { st = statSync(p) } catch { return }
    if (st.isFile()) {
      let total = 0
      try { total = readFileSync(p, 'utf8').split('\n').length } catch { total = 0 }
      out.push({ file: p, total_lines: total })
      return
    }
    let ents = []; try { ents = readdirSync(p, { withFileTypes: true }) } catch { return }
    for (const ent of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isDirectory()) { if (!skip.has(ent.name)) visit(join(p, ent.name)) }
      else if (ent.isFile()) visit(join(p, ent.name))
    }
  }
  for (const rt of roots) visit(resolve(rt))
  const seen = new Set(); const uniq = []
  for (const e of out) { if (!seen.has(e.file)) { seen.add(e.file); uniq.push(e) } }
  return uniq
}

function blankPreprocessor(src) {
  const out = []
  let cont = false
  for (const line of src.split('\n')) {
    const t = line.trimStart()
    const isDir = cont || t.startsWith('#')
    if (isDir) { out.push(' '.repeat(line.length)); cont = line.replace(/\s+$/, '').endsWith('\\') }
    else { out.push(line); cont = false }
  }
  return out.join('\n')
}

/** Replace comments and string/char literals with spaces, preserving length and newlines. */
function stripNoise(src) {
  const out = src.split('')
  const n = src.length
  let i = 0
  while (i < n) {
    const c = src[i], d = src[i + 1]
    if (c === '/' && d === '/') { out[i] = ' '; out[i + 1] = ' '; i += 2; while (i < n && src[i] !== '\n') { out[i] = ' '; i++ } continue }
    if (c === '/' && d === '*') { out[i] = ' '; out[i + 1] = ' '; i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] !== '\n') out[i] = ' '; i++ } if (i < n) { out[i] = ' '; out[i + 1] = ' '; i += 2 } continue }
    if (c === '"' || c === "'") { const q = c; out[i] = ' '; i++; while (i < n && src[i] !== q) { if (src[i] === '\\') { out[i] = ' '; i++; if (i < n && src[i] !== '\n') out[i] = ' '; i++; continue } if (src[i] !== '\n') out[i] = ' '; i++ } if (i < n) { out[i] = ' '; i++ } continue }
    i++
  }
  return out.join('')
}

function makeLineOf(code) {
  const starts = [0]
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1)
  return (idx) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1 } return lo + 1 }
}

/** Name of the function whose body opens at code[brace] === '{', or null. */
function fnNameBefore(code, brace) {
  let j = brace - 1
  while (j >= 0 && /\s/.test(code[j])) j--
  if (j < 0 || code[j] !== ')') return null
  let d = 0, k = j
  for (; k >= 0; k--) { if (code[k] === ')') d++; else if (code[k] === '(') { d--; if (d === 0) break } }
  if (k <= 0) return null
  let e = k - 1
  while (e >= 0 && /\s/.test(code[e])) e--
  let s = e
  while (s >= 0 && /[A-Za-z0-9_]/.test(code[s])) s--
  const name = code.slice(s + 1, e + 1)
  if (!name || !/^[A-Za-z_]/.test(name) || CONTROL.has(name)) return null
  return { name, at: s + 1 }
}

function findFunctions(code) {
  const fns = []
  let depth = 0, cur = null, segStart = 0
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === '{') {
      if (depth === 0) { const fn = fnNameBefore(code, i); cur = fn ? { name: fn.name, at: fn.at, stmtStart: segStart, bodyStart: i + 1, bodyEnd: -1 } : null }
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) { if (cur) { cur.bodyEnd = i; fns.push(cur); cur = null } segStart = i + 1 }
    } else if (c === ';' && depth === 0) { segStart = i + 1 }
  }
  return fns
}

function headerDeclarations(code, fns) {
  // blank out function definitions (signature + body), keep prototypes/other statements
  const chars = code.split('')
  for (const f of fns) for (let i = f.stmtStart; i <= f.bodyEnd; i++) if (chars[i] !== '\n') chars[i] = ' '
  const blank = chars.join('')
  const lineOf = makeLineOf(code)
  const decls = []
  let start = 0
  for (let i = 0; i <= blank.length; i++) {
    if (i < blank.length && blank[i] !== ';') continue
    const seg = blank.slice(start, i)
    const off = start
    start = i + 1
    const t = seg.trim()
    if (!t || t.includes('{') || t.includes('=') || t.includes('}')) continue
    if (/^(typedef|struct|enum|union)\b/.test(t)) continue
    if (t.endsWith(')')) {
      const tt = t
      let dd = 0, kk = tt.length - 1
      for (; kk >= 0; kk--) { if (tt[kk] === ')') dd++; else if (tt[kk] === '(') { dd--; if (dd === 0) break } }
      if (kk <= 0) continue
      let e = kk - 1
      while (e >= 0 && /\s/.test(tt[e])) e--
      let s = e
      while (s >= 0 && /[A-Za-z0-9_]/.test(tt[s])) s--
      const name = tt.slice(s + 1, e + 1)
      if (!name || !/^[A-Za-z_]/.test(name) || CONTROL.has(name)) continue
      const nameAt = seg.indexOf(name, Math.max(0, seg.length - (tt.length - (s + 1)) - 1))
      decls.push({ name, line: lineOf(off + (nameAt >= 0 ? nameAt : 0)) })
    }
  }
  return decls
}

/** Analyze C sources and return the three candidate lists. Exported for tests. */
/** Find the nearest Makefile above the scanned roots (up to 4 parent levels). */
function findMakefile(roots) {
  const found = []
  for (const r of roots) {
    let d
    try { d = statSync(r).isDirectory() ? resolve(r) : dirname(resolve(r)) } catch { continue }
    for (let depth = 0; depth < 4; depth++) {
      for (const name of ['Makefile', 'makefile', 'GNUmakefile']) {
        const p = join(d, name)
        try { if (statSync(p).isFile()) { found.push({ path: p, depth }); break } } catch {}
      }
      const up = dirname(d)
      if (up === d) break
      d = up
    }
  }
  found.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path))
  return found.length ? found[0].path : null
}

/** Parse `C_SOURCES` assignments (with backslash continuations) into .c paths. */
export function parseCSources(text) {
  const lines = String(text || '').split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*C_SOURCES\s*(?::=|\+=|\?=|=)\s*(.*)$/)
    if (!m) continue
    let body = m[1]
    let k = i
    while (body.trimEnd().endsWith('\\') && k + 1 < lines.length) {
      k++
      body = body.replace(/\\\s*$/, ' ') + ' ' + lines[k].trim()
    }
    for (const raw of body.split(/\s+/)) {
      if (!raw) continue
      const tok = raw.replace(/^["']|["']$/g, '').replace(/\\/g, '/')
      if (/\.c$/i.test(tok)) out.push(tok)
    }
    i = k
  }
  return out
}

/** v7.45: scanned .c files not listed in a nearby Makefile's C_SOURCES (build coverage). */
function buildCoverage(roots, files, makefileOverride) {
  const makefile = makefileOverride ? resolve(makefileOverride) : findMakefile(roots)
  if (!makefile) return { makefile: null, listed: 0, notBuilt: [] }
  let listed
  try { listed = parseCSources(readFileSync(makefile, 'utf8')) } catch { return { makefile, listed: 0, notBuilt: [], unreadable: true } }
  const base = new Set(listed.map(x => x.split('/').pop().toLowerCase()))
  const notBuilt = files
    .filter(f => f.ext === '.c' && !base.has(f.full.split(/[\\/]/).pop().toLowerCase()))
    .map(f => f.rel)
  return { makefile: relative(process.cwd(), makefile).split('\\').join('/'), listed: listed.length, notBuilt }
}

export function analyze(roots, options = {}) {
  const allFiles = [...new Set(roots.flatMap(walk))].sort()
  // shortest unambiguous display paths: relative to the common directory of all scanned files
  let displayBase = process.cwd()
  {
    const dirs = allFiles.map(f => dirname(f).split(sep))
    let common = dirs.length ? dirs[0].slice() : []
    for (const d of dirs) { let i = 0; while (i < common.length && i < d.length && common[i].toLowerCase() === d[i].toLowerCase()) i++; common = common.slice(0, i) }
    if (common.length && common.join(sep)) displayBase = common.join(sep)
  }
  const fmtPath = (p) => relative(displayBase, p).split('\\').join('/')
  const files = []
  for (const full of allFiles) {
    const raw = readFileSync(full, 'utf8')
    const code = blankPreprocessor(stripNoise(raw))
    const fns = findFunctions(code)
    files.push({ full, rel: fmtPath(full), ext: extname(full).toLowerCase(), code, fns, lineOf: makeLineOf(code) })
  }

  // ---- A. declared in header, never defined ----
  const definedAnywhere = new Set()
  for (const f of files) for (const fn of f.fns) definedAnywhere.add(fn.name)
  const declaredNotDefined = []
  for (const f of files.filter(f => f.ext === '.h')) {
    const seen = new Set()
    for (const d of headerDeclarations(f.code, f.fns)) {
      if (seen.has(d.name) || definedAnywhere.has(d.name)) continue
      seen.add(d.name)
      declaredNotDefined.push({ name: d.name, file: f.rel, line: d.line })
    }
  }

  // ---- B. g_* globals written from >=2 distinct functions ----
  const WRITE_RE = /\b(g_[A-Za-z0-9_]+)\s*(?:\[[^\]]*\])?\s*(?:=(?!=)|\+=|-=|\|=|&=|\^=|<<=|>>=|\+\+|--)/g
  const globals = new Map()
  for (const f of files) {
    for (const fn of f.fns) {
      const body = f.code.slice(fn.bodyStart, fn.bodyEnd)
      WRITE_RE.lastIndex = 0
      let m
      while ((m = WRITE_RE.exec(body))) {
        const name = m[1]
        const line = f.lineOf(fn.bodyStart + m.index)
        if (!globals.has(name)) globals.set(name, new Map())
        const wm = globals.get(name)
        if (!wm.has(fn.name)) wm.set(fn.name, { fn: fn.name, file: f.rel, line })
      }
    }
  }
  const multiWriterGlobals = [...globals.entries()]
    .map(([name, wm]) => ({ name, writers: [...wm.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line) }))
    .filter(g => g.writers.length >= 2)
    .sort((a, b) => b.writers.length - a.writers.length || a.name.localeCompare(b.name))

  // ---- C. project functions called from >=2 distinct functions ----
  const defs = new Map()
  for (const f of files.filter(f => f.ext === '.c')) for (const fn of f.fns) if (!defs.has(fn.name)) defs.set(fn.name, { file: f.rel, line: f.lineOf(fn.at) })
  const CALL_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
  const callers = new Map()
  for (const f of files.filter(f => f.ext === '.c')) {
    for (const fn of f.fns) {
      const body = f.code.slice(fn.bodyStart, fn.bodyEnd)
      CALL_RE.lastIndex = 0
      let m
      while ((m = CALL_RE.exec(body))) {
        const callee = m[1]
        if (CONTROL.has(callee) || callee === fn.name || !defs.has(callee)) continue
        const line = f.lineOf(fn.bodyStart + m.index)
        if (!callers.has(callee)) callers.set(callee, new Map())
        const cm = callers.get(callee)
        if (!cm.has(fn.name)) cm.set(fn.name, { fn: fn.name, file: f.rel, line })
      }
    }
  }
  const multiCallerFunctions = [...callers.entries()]
    .map(([name, cm]) => ({ name, def: defs.get(name), callers: [...cm.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line) }))
    .filter(f => f.callers.length >= 2)
    .sort((a, b) => b.callers.length - a.callers.length || a.name.localeCompare(b.name))
  // Annotate every C caller with its own caller count (mechanical wrapper hint). A caller
  // with >=2 callers is a wrapper candidate; a caller with <2 callers is a direct/leaf
  // path. Mixing both for a writer-like callee is exactly where guard bypasses hide.
  const callerCountOf = (fn) => (callers.get(fn) ? callers.get(fn).size : 0)
  const annotatedCallerFunctions = multiCallerFunctions.map(f => ({
    ...f,
    writerLike: isWriterLike(f.name),
    callers: f.callers.map(c => {
      const n = callerCountOf(c.fn)
      return { ...c, callerCallers: n, role: n >= 2 ? 'wrapper-cand' : 'direct' }
    }),
  }))
  const guardBypassClues = []
  for (const f of annotatedCallerFunctions) {
    if (!f.writerLike) continue
    const wrapperCallers = f.callers.filter(c => c.role === 'wrapper-cand')
    const otherCallers = f.callers.filter(c => c.role !== 'wrapper-cand')
    if (wrapperCallers.length && otherCallers.length) guardBypassClues.push({ callee: f.name, def: f.def, wrapperCallers, otherCallers })
  }
  // E clues: a state-reset writer called by a helper whose name looks like a single-channel /
  // open-loop / mode-switch helper. The helper may reset only the new mode's fields and leave
  // the previous mode's targets/timers/integrators alive -> stale state when switching back.
  const modeSwitchClues = []
  for (const f of annotatedCallerFunctions) {
    if (!isStateResetName(f.name)) continue
    const modeCallers = f.callers.filter(c => isModeSwitchName(c.fn))
    if (modeCallers.length) modeSwitchClues.push({ callee: f.name, def: f.def, callers: modeCallers })
  }
  modeSwitchClues.sort((a, b) => a.callee.localeCompare(b.callee))

  return { roots, files: files.length, declaredNotDefined, multiWriterGlobals, multiCallerFunctions: annotatedCallerFunctions, guardBypassClues, modeSwitchClues, buildCoverage: buildCoverage(roots, files, options.makefile) }
}

/** Ledger skeleton: findings/guards empty; triage = 1 header line + one `group|name||` line per A/B/C entry. */
export function buildLedgerSkeleton(res, opts = {}) {
  const triage = ['A=' + res.declaredNotDefined.length + ' B=' + res.multiWriterGlobals.length + ' C=' + res.multiCallerFunctions.length]
  for (const d of res.declaredNotDefined) triage.push('A|' + d.name + '||')
  for (const g of res.multiWriterGlobals) triage.push('B|' + g.name + '||')
  for (const f of res.multiCallerFunctions) triage.push('C|' + f.name + '||')
  return {
    review_id: opts.review_id ?? '',
    generated_at: opts.generated_at ?? '',
    route: '',
    files_scanned: res.files,
    files_requested: 0,
    files_read: 0,
    files_unread: [],
    files: [],
    state_transitions: [],
    modules: 0,
    hunters: [],
    hunters_spawned: 0,
    hunters_completed: 0,
    hunters_interrupted: 0,
    verifiers: [],
    verifiers_spawned: 0,
    findings: [],
    triage,
    guards: [],
  }
}

/** Write the UTF-8 (no BOM) ledger skeleton, creating parent dirs; returns the skeleton object. */
export function writeLedgerSkeleton(res, outPath, opts = {}) {
  const skel = buildLedgerSkeleton(res, opts)
  const full = resolve(outPath)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, JSON.stringify(skel, null, 2) + '\n', 'utf8')
  return skel
}

export function formatReport(res, limit = 60) {
  const out = []
  out.push('TRIAGE - mechanical hints, NOT findings. Verify each before filing.')
  out.push('roots: ' + res.roots.join(', ') + ' | files scanned: ' + res.files)
  out.push('')
  out.push('## A. Declared in a header, defined nowhere (' + res.declaredNotDefined.length + ') - contracts candidates')
  if (!res.declaredNotDefined.length) out.push('(none)')
  else {
    for (const d of res.declaredNotDefined.slice(0, limit)) out.push('- ' + d.name + ' - declared ' + d.file + ':' + d.line)
    if (res.declaredNotDefined.length > limit) out.push('... (+' + (res.declaredNotDefined.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  out.push('## B. g_* globals written in >=2 functions (' + res.multiWriterGlobals.length + ') - shared-state / gate candidates')
  if (!res.multiWriterGlobals.length) out.push('(none)')
  else {
    for (const g of res.multiWriterGlobals.slice(0, limit)) {
      const ws = g.writers.slice(0, 5).map(w => w.fn + '(' + w.file + ':' + w.line + ')').join(', ') + (g.writers.length > 5 ? ', +' + (g.writers.length - 5) : '')
      out.push('- ' + g.name + ' - ' + g.writers.length + ' writers: ' + ws)
    }
    if (res.multiWriterGlobals.length > limit) out.push('... (+' + (res.multiWriterGlobals.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  out.push('## C. Project functions called from >=2 functions (' + res.multiCallerFunctions.length + ') - low-level writer / gate candidates')
  if (!res.multiCallerFunctions.length) out.push('(none)')
  else {
    for (const f of res.multiCallerFunctions.slice(0, limit)) {
      const cs = f.callers.slice(0, 5).map(c => c.fn + '(' + c.file + ':' + c.line + ')').join(', ') + (f.callers.length > 5 ? ', +' + (f.callers.length - 5) : '')
      const roles = f.callers.slice(0, 5).map(c => c.fn + '=' + (c.role === 'wrapper-cand' ? 'wrapper-cand' : 'direct') + '(' + c.callerCallers + (c.callerCallers === 1 ? ' caller)' : ' callers)')).join(', ') + (f.callers.length > 5 ? ', +' + (f.callers.length - 5) + ' more' : '')
      out.push('- ' + f.name + ' [' + f.def.file + ':' + f.def.line + '] - ' + f.callers.length + ' callers: ' + cs + ' | roles: ' + roles)
    }
    if (res.multiCallerFunctions.length > limit) out.push('... (+' + (res.multiCallerFunctions.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  const clues = res.guardBypassClues || []
  out.push('## D. Guard-bypass clues (' + clues.length + ') - heuristic: writer-like callee with wrapper-candidate caller(s) AND other caller(s)')
  if (!clues.length) out.push('(none)')
  else {
    for (const g of clues.slice(0, limit)) {
      const ws = g.wrapperCallers.map(c => c.fn + '(' + c.file + ':' + c.line + ')').join(', ')
      const os = g.otherCallers.map(c => c.fn + '(' + c.file + ':' + c.line + ')').join(', ')
      out.push('- ' + g.callee + ' [' + g.def.file + ':' + g.def.line + '] - wrapper-cand: ' + ws + ' | other callers: ' + os + ' -> check every other caller reaches ' + g.callee + ' through the same guard as the wrapper-candidate')
    }
    if (clues.length > limit) out.push('... (+' + (clues.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  const modeClues = res.modeSwitchClues || []
  out.push('## E. Mode-switch cleanup clues (' + modeClues.length + ') - heuristic: state-reset callee called by a single-channel / mode-switch-looking helper')
  if (!modeClues.length) out.push('(none)')
  else {
    for (const m of modeClues.slice(0, limit)) {
      const cs = m.callers.map(c => c.fn + '(' + c.file + ':' + c.line + ')').join(', ')
      out.push('- ' + m.callee + ' [' + m.def.file + ':' + m.def.line + '] <- ' + cs + ' -> verify the helper clears ALL state the other modes consume (target/step timers/integrators), not only its own mode fields')
    }
    if (modeClues.length > limit) out.push('... (+' + (modeClues.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  const bc = res.buildCoverage || { makefile: null, listed: 0, notBuilt: [] }
  out.push('## F. Build coverage: scanned .c files not in Makefile C_SOURCES (' + bc.notBuilt.length + ') - verify: legacy/unused vs missing from build (P2 candidate)')
  if (!bc.makefile) out.push('(skipped: no Makefile found above the roots)')
  else {
    out.push('makefile: ' + bc.makefile + ' | C_SOURCES .c entries: ' + bc.listed)
    if (!bc.notBuilt.length) out.push('(none)')
    for (const f of bc.notBuilt.slice(0, limit)) out.push('- ' + f + ' - scanned but not in C_SOURCES; if the requested scope expects it compiled, file a P2 (dead hooks/protectors); a declared legacy file is only a note')
    if (bc.notBuilt.length > limit) out.push('... (+' + (bc.notBuilt.length - limit) + ' more; raise --limit)')
  }
  out.push('')
  out.push('Next: for each guard/gate you saw, check its writer/caller list above; a guarded wrapper is not the only writer. Give EVERY A/B/C entry a disposition (finding or checked-no-issue + reason) - do not silently skip any; keep it cheap (one line from notes; deep-check only writer-like C entries whose callers include a guard/wrapper). Section D is only a clue: wrapper-cand = a caller that itself has >=2 callers; compare it with the other callers and verify each one goes through the same guard (a direct task/ISR/callback caller is a bypass candidate). Section E lists state-reset callees called by mode-switch-looking helpers: open each helper and check it clears ALL state the other modes consume (target/step timers/integrators), not only the fields it sets; sibling command handlers may clear state differently, so when filing a gate/trigger finding list only the entries you traced to the bad state - never generalize by name. An RMW race needs another context writing the SAME register (BSRR/ODR != CRL/CRH). Also fill the ledger route record before deep reading: route (fast/divide/fallback), files_requested/files_read/modules counted over the FULL requested scope (headers, sources, startup/assembly and collapsed folders - never only .c), keeping files_scanned from this run; >=~12 files or >=6 modules requires divide-and-verify (2-3 hunters + an independent verifier record per numbered finding).')
  return out.join('\n')
}

function main(argv) {
  let limit = 60, asJson = false, ledgerPath = '', scopeMode = false, makefilePath = ''
  const roots = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') asJson = true
    else if (a === '--scope') scopeMode = true
    else if (a === '--makefile') { makefilePath = argv[++i] || ''; if (!makefilePath) { console.error('--makefile needs a path'); process.exit(2) } }
    else if (a === '--ledger') { ledgerPath = argv[++i] || ''; if (!ledgerPath) { console.error('--ledger needs an output path'); process.exit(2) } }
    else if (a === '--limit') { limit = Number(argv[++i]); if (!Number.isFinite(limit) || limit < 1) limit = 60 }
    else if (a === '-h' || a === '--help') { console.log('usage: node triage.mjs <dir-or-file>... [--limit N] [--json] [--scope] [--ledger <out.json>] [--makefile <path>]'); process.exit(0) }
    else roots.push(a)
  }
  if (!roots.length) { console.error('usage: node triage.mjs <dir-or-file>... [--limit N] [--json] [--scope] [--ledger <out.json>] [--makefile <path>]'); process.exit(2) }
  if (scopeMode) { console.log(JSON.stringify(enumerateScope(roots), null, 2)); return }
  const res = analyze(roots, makefilePath ? { makefile: makefilePath } : {})
  if (ledgerPath) {
    const review_id = 'review-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    const skel = writeLedgerSkeleton(res, ledgerPath, { review_id, generated_at: new Date().toISOString() })
    ;(asJson ? console.error : console.log)('ledger skeleton written: ' + ledgerPath + ' (review_id=' + skel.review_id + '; ' + skel.triage.length + ' triage lines = 1 header + ' + (skel.triage.length - 1) + ' entries; fill route/files_requested/files_read/files_unread/files coverage/modules (keep files_scanned=' + skel.files_scanned + '), hunters (per-spawn objects)/hunter counts/verifiers/verifiers_spawned, then every group|name|disposition|reason)')
  }
  if (asJson) console.log(JSON.stringify(res, null, 2))
  else console.log(formatReport(res, limit))
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
if (invokedPath && invokedPath.toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) main(process.argv.slice(2))
