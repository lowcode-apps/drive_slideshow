import type { Config } from './types'

export const DEFAULT_CONFIG: Config = {
  folderId: '',
  exclude: ['Screenshots', 'WhatsApp Images'],
  intervalSec: 10,
  transitionMs: 600,
  order: 'random',
  loop: true,
  includeVideos: false,
  maxVideoSec: null,
  muted: false,
  targetWidth: 3840,
  cacheGB: 2,
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/**
 * Merge a partial config over a base, clamping anything that could wedge the
 * player (a zero interval, a negative width) rather than rejecting the whole
 * request. Unknown keys are dropped.
 */
export function mergeConfig(base: Config, patch: Partial<Config>): Config {
  const out: Config = { ...base }

  if (typeof patch.folderId === 'string') out.folderId = patch.folderId.trim()
  if (Array.isArray(patch.exclude)) {
    out.exclude = patch.exclude.filter((s): s is string => typeof s === 'string').map((s) => s.trim())
  }
  if (Number.isFinite(patch.intervalSec)) out.intervalSec = clamp(Number(patch.intervalSec), 2, 600)
  if (Number.isFinite(patch.transitionMs)) out.transitionMs = clamp(Number(patch.transitionMs), 0, 5000)
  if (patch.order === 'random' || patch.order === 'chronological') out.order = patch.order
  if (typeof patch.loop === 'boolean') out.loop = patch.loop
  if (typeof patch.includeVideos === 'boolean') out.includeVideos = patch.includeVideos
  if (patch.maxVideoSec === null) out.maxVideoSec = null
  else if (Number.isFinite(patch.maxVideoSec)) out.maxVideoSec = clamp(Number(patch.maxVideoSec), 1, 3600)
  if (typeof patch.muted === 'boolean') out.muted = patch.muted
  if (Number.isFinite(patch.targetWidth)) out.targetWidth = clamp(Number(patch.targetWidth), 480, 3840)
  if (Number.isFinite(patch.cacheGB)) out.cacheGB = clamp(Number(patch.cacheGB), 0, 100)

  return out
}
