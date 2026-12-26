export type MediaKind = 'photo' | 'video'

/** One playable item. Written to the index; sent to the player as-is. */
export interface IndexEntry {
  id: string
  name: string
  kind: MediaKind
  mimeType: string
  size: number
  /** ISO 8601. See takenFrom for how much to trust it. */
  takenAt: string
  takenFrom: 'exif' | 'name' | 'created'
  width?: number
  height?: number
  durationMs?: number
  hasThumbnail: boolean
  /** Nearest parent folder name, for the info overlay. */
  folder: string
}

export interface Config {
  folderId: string
  exclude: string[]
  intervalSec: number
  transitionMs: number
  order: 'random' | 'chronological'
  loop: boolean
  /** false in v1: videos are indexed but not played. */
  includeVideos: boolean
  maxVideoSec: number | null
  muted: boolean
  /** 3840 for the TV browser on the 4K panel, 1920 for AirPlay mirroring. */
  targetWidth: number
  /** Mac mode only; Cloudflare uses the edge cache with a TTL. */
  cacheGB: number
}

export interface Position {
  seed: number
  cursor: number
  order: Config['order']
}

export interface TokenSet {
  access: string
  refresh: string
  /** Epoch ms at which the access token stops working. */
  expiresAt: number
}

export interface IndexMeta {
  indexedAt: string
  itemCount: number
}

export interface Credentials {
  clientId: string
  clientSecret: string
}
