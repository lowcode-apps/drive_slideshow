import type { Config, IndexEntry } from './types'

/** Small, fast, and identical on every run for a given seed. */
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Ordering lives on the server so the player, a restart and (in v2) the phone
 * remote all walk the same list. Random is a seeded Fisher-Yates: no repeats
 * until every item has played, and the same seed resumes the same order.
 */
export function orderItems(
  entries: IndexEntry[],
  order: Config['order'],
  seed: number,
): IndexEntry[] {
  const items = entries.slice()
  if (order === 'chronological') {
    items.sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    return items
  }
  const rand = mulberry32(seed)
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

export function playable(entries: IndexEntry[], cfg: Config): IndexEntry[] {
  return cfg.includeVideos ? entries : entries.filter((e) => e.kind === 'photo')
}
