// Trial writers never look up a signed-in user's key. Only trial drafts can
// appear in the public portal's local workspace, even on a shared device.
const trials = [
  ['campus', '校内试写', 'login&resume=campus'],
  ['guest', '校外试写', 'login&resume=guest'],
  ['blank', '自由试写', '1'],
  ['example', '示例改写', 'example'],
]
export const trialKey = id => 'shuimu:trial:1:' + id

function parse(raw) {
  try {
    const value = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  return {}
}

export function readObject(key) {
  try { return parse(localStorage.getItem(key)) } catch { return {} }
}

export function trialDrafts() {
  const result = []
  for (const [id, label, query] of trials) {
    const draft = readObject(trialKey(id))
    if (!draft.updated) continue
    result.push({
      id, label, href: './submit/?demo=' + query,
      title: typeof draft.title === 'string' ? draft.title.trim() : '',
      updated: draft.updated,
    })
  }
  return result.sort((a, b) => b.updated - a.updated)
}

// Writes are synchronous so a reload immediately after an input event is safe.
// A stale tab must not overwrite a newer draft or undo another tab's deletion.
export function draftSlot(key) {
  let version
  try { version = localStorage.getItem(key) } catch {}
  const value = parse(version)
  function replace(next, force = false) {
    try {
      if (!force && localStorage.getItem(key) !== version) return 'conflict'
      const raw = next === null ? null : JSON.stringify(next)
      if (raw === null) localStorage.removeItem(key)
      else localStorage.setItem(key, raw)
      version = raw
      return 'saved'
    } catch {
      return 'unavailable'
    }
  }
  return {value, replace}
}
