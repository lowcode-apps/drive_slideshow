const API = 'https://www.googleapis.com/drive/v3'

export const FILE_FIELDS =
  'id,name,mimeType,size,createdTime,hasThumbnail,thumbnailLink,' +
  'imageMediaMetadata(time,width,height),videoMediaMetadata(durationMillis,width,height)'

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  createdTime?: string
  hasThumbnail?: boolean
  thumbnailLink?: string
  imageMediaMetadata?: { time?: string; width?: number; height?: number }
  videoMediaMetadata?: { durationMillis?: string; width?: number; height?: number }
}

export const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** Exponential backoff on 429 and 5xx, three attempts, then give up. */
async function driveFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  let delay = 500
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
    })
    if (res.ok || res.status === 403 || res.status === 404) return res
    if (attempt >= 2 || (res.status !== 429 && res.status < 500)) return res
    await new Promise((r) => setTimeout(r, delay))
    delay *= 3
  }
}

export async function getFile(token: string, id: string): Promise<DriveFile | null> {
  const url = `${API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`
  const res = await driveFetch(url, token)
  if (!res.ok) return null
  return (await res.json()) as DriveFile
}

/** One page of a folder's direct children. */
export async function listChildren(
  token: string,
  folderId: string,
  pageToken?: string,
): Promise<{ files: DriveFile[]; nextPageToken?: string }> {
  const u = new URL(`${API}/files`)
  u.searchParams.set('q', `'${folderId}' in parents and trashed = false`)
  u.searchParams.set('pageSize', '1000')
  u.searchParams.set('fields', `nextPageToken, files(${FILE_FIELDS})`)
  u.searchParams.set('supportsAllDrives', 'true')
  u.searchParams.set('includeItemsFromAllDrives', 'true')
  if (pageToken) u.searchParams.set('pageToken', pageToken)

  const res = await driveFetch(u.toString(), token)
  if (!res.ok) throw new Error(`files.list failed: ${res.status} ${await res.text()}`)
  return (await res.json()) as { files: DriveFile[]; nextPageToken?: string }
}

/**
 * Drive hands back a thumbnailLink ending in a size suffix like `=s220`.
 * Swapping the number is what gets a TV-sized JPEG without downloading the
 * original, and Google applies EXIF rotation and decodes HEIC on the way.
 */
export function sizedThumbnail(link: string, width: number): string {
  return /=s\d+(-[a-z]+)*$/.test(link)
    ? link.replace(/=s\d+(-[a-z]+)*$/, `=s${width}`)
    : `${link}=s${width}`
}

export function fetchThumbnail(token: string, link: string): Promise<Response> {
  return driveFetch(link, token)
}

/** Original bytes. Used for files with no thumbnail, and for video in v2. */
export function fetchOriginal(token: string, id: string, range?: string | null): Promise<Response> {
  const url = `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`
  return driveFetch(url, token, range ? { headers: { range } } : {})
}
