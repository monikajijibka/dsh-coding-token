// Coding preset's PTC root: the official PtcToolRegistry with program bindings
// filtered to the positive Coding allow list. The filter removes tools that are
// registered directly in an agent scope (notably dsh-cua's cua_run_code), which
// tools.restrict() cannot see because own contributions bypass ancestor masks.
import { allowedToolsForPlatform } from './tool-policy.js'
import { importHostModule } from './host-runtime.js'

export const name = 'coding-ptc-root'
export const inject = ['tools', 'systemPrompt', 'ptcRuntime']

/** Build a PtcToolRegistry subclass whose program bindings/SDK only expose allowed tools. */
export function createFilteredRegistryClass(Base, allowedNames = allowedToolsForPlatform()) {
  if (typeof Base !== 'function') throw new TypeError('PtcToolRegistry base must be a class')
  const allowed = new Set(allowedNames)
  return class CodingPtcToolRegistry extends Base {
    bindings(scope, toolStep) {
      const visible = super.bindings(scope, toolStep)
      if (!Array.isArray(visible)) {
        throw new TypeError('PtcToolRegistry.bindings() must return an array; refusing to expose an unfiltered PTC surface')
      }
      return visible.filter(definition => allowed.has(definition?.name))
    }
  }
}

/** Install the filtered root from an already-loaded host module (exported for tests). */
export function installFilteredRegistry(ctx, config, module, allowedNames = allowedToolsForPlatform()) {
  const Base = module?.PtcToolRegistry ?? module?.default?.PtcToolRegistry ?? module?.default
  if (typeof Base === 'function') {
    const Registry = createFilteredRegistryClass(Base, allowedNames)
    const root = new Registry(ctx, { name: 'run_code', config: config ?? {}, host: 'bound' })
    const release = root.mountRoot()
    return { mode: 'filtered', root, release }
  }
  // Never fall back to the official unfiltered root: doing so would expose
  // tools outside the Coding allow list through run_code's program bindings.
  throw new Error('host module @deepseek-ai/dsh-tool-registry-ptc exports no compatible PtcToolRegistry; refusing to install an unfiltered PTC root')
}

export async function apply(ctx, config = {}) {
  const module = await importHostModule('@deepseek-ai/dsh-tool-registry-ptc')
  installFilteredRegistry(ctx, config, module)
}
