import { fetchOriginal, fetchThumbnail, getFile, sizedThumbnail } from './drive'
import { photoKey, type Store } from './store'
import type { IndexEntry } from './types'

const DAY = 86_400

/**
 * Cache, then Drive's resized thumbnail, then the original as a fallback.
 * The player only ever receives JPEG, already rotated and already the right
 * size, because Google does the work on its side.
 */
export async function photoResponse(
  store: Store,
  token: string,
  entry: IndexEntry,
  width: number,
): Promise<Response> {
  const key = photoKey(entry.id, width)

  const cached = await store.cacheGet(key)
  if (cached) return withHeaders(cached, 'hit')

  const upstream = await fetchPhotoBytes(token, entry, width)
  if (!upstream.ok) {
    return new Response(`upstream ${upstream.status}`, { status: 502 })
  }

  const body = await upstream.arrayBuffer()
  const res = new Response(body, {
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'image/jpeg',
      'cache-control': `public, max-age=${DAY}`,
    },
  })
  await store.cachePut(key, res.clone()).catch(() => {
    // A full disk or an unavailable edge cache must not stop the show.
  })
  return withHeaders(res, 'miss')
}

async function fetchPhotoBytes(
  token: string,
  entry: IndexEntry,
  width: number,
): Promise<Response> {
  if (entry.hasThumbnail) {
    // thumbnailLink is short-lived, so it is never stored in the index; it is
    // re-read here and the 403 retry covers the case where it expired between
    // the read and the fetch.
    const fresh = await getFile(token, entry.id)
    if (fresh?.thumbnailLink) {
      const first = await fetchThumbnail(token, sizedThumbnail(fresh.thumbnailLink, width))
      if (first.ok) return first
      if (first.status === 403) {
        const again = await getFile(token, entry.id)
        if (again?.thumbnailLink) {
          const second = await fetchThumbnail(token, sizedThumbnail(again.thumbnailLink, width))
          if (second.ok) return second
        }
      }
    }
  }
  return fetchOriginal(token, entry.id)
}

function withHeaders(r: Response, cacheState: 'hit' | 'miss'): Response {
  const headers = new Headers(r.headers)
  headers.set('cache-control', `public, max-age=${DAY}`)
  headers.set('x-slideshow-cache', cacheState)
  return new Response(r.body, { status: r.status, headers })
}
