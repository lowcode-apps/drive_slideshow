import type { Config, IndexEntry, IndexMeta, Position, TokenSet } from './types'

/**
 * The seam between the two deployment modes. KvStore (Cloudflare) and
 * FileStore (Mac) are the only two implementations, and they live in their own
 * modules so that neither mode's platform imports reach the other's bundle.
 */
export interface Store {
  getToken(): Promise<TokenSet | null>
  putToken(t: TokenSet): Promise<void>
  clearToken(): Promise<void>

  getConfig(): Promise<Config>
  putConfig(c: Config): Promise<void>

  getIndex(): Promise<IndexEntry[] | null>
  getIndexMeta(): Promise<IndexMeta | null>
  putIndex(entries: IndexEntry[], indexedAt: string): Promise<void>

  getPosition(): Promise<Position | null>
  putPosition(p: Position): Promise<void>

  /** Null on a miss. The Response body is still unread. */
  cacheGet(key: string): Promise<Response | null>
  cachePut(key: string, r: Response): Promise<void>
  /** Bytes currently cached, or null where the number is not cheap to know. */
  cacheSize(): Promise<number | null>
}

/** Stable cache key for a resized photo. */
export const photoKey = (id: string, width: number) => `${id}/${width}`

/* --- AES-GCM helpers, shared by both stores ------------------------------- */

const b64encode = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const b64decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function importKey(keyB64: string): Promise<CryptoKey> {
  const raw = b64decode(keyB64)
  if (raw.length !== 32) throw new Error('TOKEN_KEY must be 32 bytes, base64 encoded')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptJson(keyB64: string, value: unknown): Promise<string> {
  const key = await importKey(keyB64)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plain = new TextEncoder().encode(JSON.stringify(value))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
  return `${b64encode(iv)}.${b64encode(new Uint8Array(ct))}`
}

export async function decryptJson<T>(keyB64: string, blob: string): Promise<T | null> {
  const [ivB64, ctB64] = blob.split('.')
  if (!ivB64 || !ctB64) return null
  try {
    const key = await importKey(keyB64)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64decode(ivB64) },
      key,
      b64decode(ctB64),
    )
    return JSON.parse(new TextDecoder().decode(plain)) as T
  } catch {
    // Wrong key, or a rotated TOKEN_KEY. Treat as "no token" and re-auth.
    return null
  }
}
