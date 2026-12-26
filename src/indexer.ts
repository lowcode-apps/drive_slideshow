import { FOLDER_MIME, getFile, listChildren, type DriveFile } from './drive'
import type { Config, IndexEntry } from './types'

export interface IndexResult {
  entries: IndexEntry[]
  skipped: number
  folders: number
}

/**
 * Walk the configured folder breadth-first and keep every image and video.
 * Metadata only: not one file byte is downloaded here.
 */
export async function buildIndex(token: string, cfg: Config): Promise<IndexResult> {
  if (!cfg.folderId) throw new Error('No folderId configured')

  const excluded = new Set(cfg.exclude.map((s) => s.toLowerCase()))
  const root = await getFile(token, cfg.folderId)
  const queue: Array<{ id: string; name: string }> = [
    { id: cfg.folderId, name: root?.name ?? 'root' },
  ]

  const entries: IndexEntry[] = []
  const seen = new Set<string>()
  let skipped = 0
  let folders = 0

  while (queue.length) {
    const folder = queue.shift()!
    folders++
    let pageToken: string | undefined

    do {
      const page = await listChildren(token, folder.id, pageToken)
      for (const f of page.files) {
        if (f.mimeType === FOLDER_MIME) {
          if (excluded.has(f.name.toLowerCase())) continue
          queue.push({ id: f.id, name: f.name })
          continue
        }
        const kind = f.mimeType.startsWith('image/')
          ? 'photo'
          : f.mimeType.startsWith('video/')
            ? 'video'
            : null
        if (!kind) {
          skipped++
          continue
        }
        // A file can appear under two parents; the index must not play it twice.
        if (seen.has(f.id)) continue
        seen.add(f.id)
        entries.push(toEntry(f, kind, folder.name))
      }
      pageToken = page.nextPageToken
    } while (pageToken)
  }

  entries.sort((a, b) => a.takenAt.localeCompare(b.takenAt))
  return { entries, skipped, folders }
}

function toEntry(f: DriveFile, kind: 'photo' | 'video', folder: string): IndexEntry {
  const { takenAt, takenFrom } = resolveTakenAt(f)
  const meta = kind === 'photo' ? f.imageMediaMetadata : f.videoMediaMetadata
  return {
    id: f.id,
    name: f.name,
    kind,
    mimeType: f.mimeType,
    size: Number(f.size ?? 0),
    takenAt,
    takenFrom,
    width: meta?.width,
    height: meta?.height,
    durationMs: f.videoMediaMetadata?.durationMillis
      ? Number(f.videoMediaMetadata.durationMillis)
      : undefined,
    hasThumbnail: Boolean(f.hasThumbnail),
    folder,
  }
}

/**
 * Three tiers, best first. EXIF is the only one that says when the shutter
 * actually fired; the camera's file name is a good second; createdTime is when
 * the file reached Drive, which for a bulk upload is one timestamp for
 * thousands of photos. takenFrom is kept so bad ordering is diagnosable.
 */
export function resolveTakenAt(f: DriveFile): { takenAt: string; takenFrom: IndexEntry['takenFrom'] } {
  const exif = f.imageMediaMetadata?.time
  if (exif) {
    // "2024:01:15 12:34:56" — nominal local time, with no zone of its own.
    const m = exif.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
    if (m) return { takenAt: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`, takenFrom: 'exif' }
  }

  const n = f.name.match(/(20\d{2})(\d{2})(\d{2})[_\-T]?(\d{2})(\d{2})(\d{2})/)
  if (n) {
    const [, y, mo, d, h, mi, s] = n
    if (+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 && +h < 24 && +mi < 60 && +s < 60) {
      return { takenAt: `${y}-${mo}-${d}T${h}:${mi}:${s}.000Z`, takenFrom: 'name' }
    }
  }

  return { takenAt: f.createdTime ?? new Date(0).toISOString(), takenFrom: 'created' }
}
