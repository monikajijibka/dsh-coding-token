/**
 * In-memory per-session loop-check overrides.
 *
 * The preset owns the default (the v0.3.0 Coding preset mounts coding-focus
 * with loopCheck: true). A session with no recorded override follows that
 * default. An explicit user action (/loop-check on|off, or the panel button
 * which calls that command) stores a true/false override for that session.
 * Overrides live for the life of the host process and are never written into
 * presets, profile config or session logs.
 */
const overrides = new WeakMap()

/** Effective state: an explicit override wins, otherwise follow presetDefault. */
export function isLoopCheckEnabled(session, presetDefault = false) {
  if (session === null || typeof session !== 'object') return false
  if (overrides.has(session)) return overrides.get(session) === true
  return presetDefault === true
}

/** Store an explicit per-session override; false is kept, not deleted. */
export function setLoopCheckEnabled(session, enabled) {
  if (session === null || typeof session !== 'object') return false
  overrides.set(session, enabled === true)
  return true
}

/** Parse /loop-check arguments: '' | 'status' | 'on' | 'off' | 'toggle' (case-insensitive). */
export function parseLoopCheckInput(rawInput) {
  const s = String(rawInput ?? '').trim().toLowerCase()
  if (s === '' || s === 'status') return 'status'
  if (s === 'toggle' || s === 'switch') return 'toggle'
  if (s === 'on' || s === 'enable' || s === 'true' || s === '1' || s === '开' || s === '开启') return 'on'
  if (s === 'off' || s === 'disable' || s === 'false' || s === '0' || s === '关' || s === '关闭') return 'off'
  return null
}

/** Decide the next enabled value from the requested action and the current state. */
export function nextLoopCheckEnabled(action, currentEnabled) {
  if (action === 'on') return true
  if (action === 'off') return false
  if (action === 'toggle') return !(currentEnabled === true)
  return currentEnabled === true
}
