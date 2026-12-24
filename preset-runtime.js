// Publish the Coding preset dynamically from the installed official PTC declaration.
//
// Boot never waits: the first publication runs in the background, and the
// registry's resolve() is wrapped so a Coding conversation waits at most
// timeoutMs for the first publication or a changed declaration to be applied.
// A bundled static Coding snapshot is the safe fallback when the live
// declaration cannot be read/parsed/derived or its registration fails.
import { readFileSync } from 'node:fs'
import { deriveCodingPreset } from './preset-derive.js'
import { loadYaml, parseOfficialPlugins, parsePresetPatch } from './host-runtime.js'

export const CODING_PRESET_ID = 'coding'
export const CHECK_TIMEOUT_MS = 5000
export const STATIC_PRESET_URL = new URL('./presets/coding-static.json', import.meta.url)

export function loadStaticCodingPreset(url = STATIC_PRESET_URL) {
  const preset = JSON.parse(readFileSync(url, 'utf8'))
  if (!preset || !Array.isArray(preset.plugins) || preset.plugins.length === 0) {
    throw new TypeError('bundled static Coding preset snapshot is missing plugins')
  }
  return preset
}

/** Default loop-check setting declared by a preset's coding-focus row. */
export function loopCheckDefaultOfPreset(preset) {
  const visit = rows => {
    for (const row of rows ?? []) {
      if (row === null || typeof row !== 'object') continue
      if (row.id === 'coding-focus' || row.name === 'dsh-coding-token/focus') return row.config?.loopCheck === true
      if (row.group && Array.isArray(row.config)) {
        const nested = visit(row.config)
        if (nested !== undefined) return nested
      }
    }
    return undefined
  }
  return visit(preset?.plugins) === true
}

const FRESH_MARK = Symbol.for('dsh-coding-token.freshness')

/** Run check() before resolving the Coding preset; never block longer than timeoutMs and ignore check failures. */
export function checkBeforeResolve(registry, check, { ids = [CODING_PRESET_ID], timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const original = registry?.resolve
  if (typeof original !== 'function' || original[FRESH_MARK] === true) return () => {}
  const hadOwn = Object.hasOwn(registry, 'resolve')
  const patched = async function resolve(id, ...rest) {
    if (ids.includes(id ?? registry.defaultId)) {
      let timer
      // Keep the timeout referenced: otherwise a never-settling check can leave
      // resolve() pending when the event loop has no other active handles.
      const timeout = new Promise(done => { timer = setTimeout(done, timeoutMs) })
      try {
        await Promise.race([Promise.resolve().then(check).catch(() => {}), timeout])
      } finally {
        clearTimeout(timer)
      }
    }
    return original.call(registry, id, ...rest)
  }
  Object.defineProperty(patched, FRESH_MARK, { value: true })
  Object.defineProperty(registry, 'resolve', { value: patched, configurable: true, writable: true })
  return () => {
    if (registry.resolve !== patched) return
    if (hadOwn) Object.defineProperty(registry, 'resolve', { value: original, configurable: true, writable: true })
    else delete registry.resolve
  }
}

/**
 * Start the background Coding preset publisher on the agentPresets-ready child context.
 * @param ctx - context carrying agentPresets (also logger/on/effect when available)
 * @param options - test injection points: staticPreset, yaml, parsePresetPatch, derive, readDocument, logger
 */
export function startCodingPresetPublisher(ctx, options = {}) {
  const registry = options.registry ?? ctx.agentPresets
  if (!registry || typeof registry.register !== 'function' || typeof registry.readDocument !== 'function') {
    throw new TypeError('agentPresets registry (register/readDocument) is required')
  }
  const staticPreset = options.staticPreset ?? loadStaticCodingPreset(options.staticPresetUrl)
  const derive = options.derive ?? deriveCodingPreset
  const parse = options.parsePresetPatch ?? (options.yaml
    ? text => ({ id: 'ptc', plugins: parseOfficialPlugins(text, options.yaml) })
    : text => ({ id: 'ptc', plugins: parseOfficialPlugins(text) }))
  const readDocument = options.readDocument ?? (id => registry.readDocument(id))
  const logger = options.logger ?? {
    info: (...args) => { try { ctx.logger?.info?.(...args) } catch {} },
    warn: (...args) => { try { ctx.logger?.warn?.(...args) } catch {} },
    error: (...args) => { try { ctx.logger?.error?.(...args) } catch {} },
  }
  let disposed = false
  let unregister
  let lastGood
  let lastSignature
  let currentSource = 'unpublished'
  let queue = Promise.resolve()

  const readOfficialText = async () => {
    const doc = await readDocument('ptc')
    const text = typeof doc === 'string' ? doc : doc?.content
    if (typeof text !== 'string' || !text.trim()) throw new Error('official ptc declaration is empty')
    return { text, doc, signature: JSON.stringify([text, doc?.name ?? '', doc?.description ?? '']) }
  }

  const signatureOf = async () => {
    try { return (await readOfficialText()).signature } catch (error) { return 'unavailable:' + (error?.message ?? String(error)) }
  }

  const build = async () => {
    try {
      const { text, doc } = await readOfficialText()
      const upstream = parse(text, doc)
      if (!upstream || !Array.isArray(upstream.plugins) || upstream.plugins.length === 0) throw new Error('official ptc declaration parsed to no plugin rows')
      const { preset, report } = derive(upstream, staticPreset)
      return { definition: preset, source: 'live-official-ptc', report }
    } catch (error) {
      logger.warn(`coding-token: live official PTC declaration unavailable (${error?.message ?? error}); using bundled static Coding snapshot`)
      return { definition: structuredClone(staticPreset), source: 'static-fallback', error: error?.message ?? String(error) }
    }
  }

  const publish = async definition => {
    await unregister?.()
    unregister = undefined
    try {
      const release = await registry.register(definition)
      unregister = release
      lastGood = definition
    } catch (error) {
      if (lastGood !== undefined && !disposed) {
        try { unregister = await registry.register(lastGood) }
        catch (restoreError) { throw new AggregateError([error, restoreError], 'Coding preset update and restoration both failed') }
      }
      throw error
    }
  }

  const refresh = () => {
    queue = queue.then(async () => {
      if (disposed) return
      const built = await build()
      let note = built.source === 'live-official-ptc' && built.report
        ? `upstreamRows=${built.report.upstreamRows}; derivedRows=${built.report.derivedRows}; replaced=${built.report.replaced.join(',') || '-'}; excluded=${built.report.excluded.length}`
        : (built.error ? `reason=${built.error}` : '')
      try {
        await publish(built.definition)
        currentSource = built.source
      } catch (error) {
        if (built.source === 'static-fallback') throw error
        if (lastGood !== undefined && !(error instanceof AggregateError)) {
          // publish() already restored the previous good definition after the
          // failed swap; keep serving it instead of downgrading to the static snapshot.
          logger.warn(`coding-token: derived Coding preset registration failed (${error?.message ?? error}); kept the last good Coding preset`)
          currentSource = 'last-good'
          note = 'kept previous last-good definition'
        } else {
          logger.warn(`coding-token: derived Coding preset registration failed (${error?.message ?? error}); using bundled static Coding snapshot`)
          await publish(structuredClone(staticPreset))
          currentSource = 'static-fallback'
          note = `reason=${error?.message ?? error}`
        }
      }
      logger.info?.(`coding-token: Coding preset published (source=${currentSource}${note ? '; ' + note : ''})`)
      lastSignature = await signatureOf()
    })
    const operation = queue
    queue = operation.catch(error => {
      logger.error?.(`coding-token: Coding preset publication failed: ${error?.message ?? error}`)
    })
    return operation
  }

  let published
  const detect = async () => {
    await published.catch(() => {})
    if (disposed) return
    const signature = await signatureOf()
    if (signature !== lastSignature) await refresh().catch(() => {})
  }

  published = refresh().catch(error => {
    logger.error?.(`coding-token: initial Coding preset publication failed: ${error?.message ?? error}`)
  })

  const restoreResolve = checkBeforeResolve(registry, detect)
  let unsubscribe
  try {
    if (typeof ctx.on === 'function') unsubscribe = ctx.on('loader/volatile-update', () => { void detect() })
  } catch {}
  const cleanup = () => {
    if (disposed) return
    disposed = true
    restoreResolve()
    try { unsubscribe?.() } catch {}
  }
  if (typeof ctx.effect === 'function') {
    try { ctx.effect(() => cleanup, 'coding-token: dynamic Coding preset publisher') } catch {}
  }

  return {
    published,
    refresh,
    detect,
    get source() { return currentSource },
    get lastGood() { return lastGood },
    async dispose() {
      cleanup()
      await queue.catch(() => {})
      await unregister?.()
      unregister = undefined
    },
  }
}
