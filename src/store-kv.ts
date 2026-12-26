import { DEFAULT_CONFIG, mergeConfig } from './config'
import { decryptJson, encryptJson, type Store } from './store'
import type { Config, IndexEntry, IndexMeta, Position, TokenSet } from './types'

const K = {
  token: 'token',
  config: 'config',
  index: 'index',
  indexMeta: 'index:meta',
  position: 'position',
} as const

/**
 * Cloudflare store: KV for state, the edge cache for photos.
 *
 * Two platform limits shape this class.
 *
 * 1. The KV free plan allows 1,000 writes a day. The player is what keeps
 *    position writes inside that budget (it flushes at most once a minute);
 *    the guard in putPosition is only a backstop against a client that does
 *    not, and it is per-isolate, so it is advisory rather than a real limit.
 * 2. Workers served from a workers.dev subdomain are not fronted by the cache,
 *    so cachePut succeeds and stores nothing. Correct output, every photo
 *    re-fetched from Drive. A custom domain fixes it. See design/PLAN.md.
 */
export class KvStore implements Store {
  private lastPositionWrite = 0

  constructor(
    private kv: KVNamespace,
    private tokenKey: string,
  ) {}

  async getToken(): Promise<TokenSet | null> {
    const blob = await this.kv.get(K.token, 'text')
    if (!blob) return null
    return decryptJson<TokenSet>(this.tokenKey, blob)
  }

  async putToken(t: TokenSet): Promise<void> {
    await this.kv.put(K.token, await encryptJson(this.tokenKey, t))
  }

  async clearToken(): Promise<void> {
    await this.kv.delete(K.token)
  }

  async getConfig(): Promise<Config> {
    const stored = await this.kv.get<Partial<Config>>(K.config, 'json')
    return stored ? mergeConfig(DEFAULT_CONFIG, stored) : { ...DEFAULT_CONFIG }
  }

  async putConfig(c: Config): Promise<void> {
    await this.kv.put(K.config, JSON.stringify(c))
  }

  async getIndex(): Promise<IndexEntry[] | null> {
    return this.kv.get<IndexEntry[]>(K.index, 'json')
  }

  async getIndexMeta(): Promise<IndexMeta | null> {
    return this.kv.get<IndexMeta>(K.indexMeta, 'json')
  }

  async putIndex(entries: IndexEntry[], indexedAt: string): Promise<void> {
    await this.kv.put(K.index, JSON.stringify(entries))
    await this.kv.put(K.indexMeta, JSON.stringify({ indexedAt, itemCount: entries.length }))
  }

  async getPosition(): Promise<Position | null> {
    return this.kv.get<Position>(K.position, 'json')
  }

  async putPosition(p: Position): Promise<void> {
    const now = Date.now()
    if (now - this.lastPositionWrite < 55_000) return
    this.lastPositionWrite = now
    await this.kv.put(K.position, JSON.stringify(p))
  }

  async cacheGet(key: string): Promise<Response | null> {
    const hit = await caches.default.match(cacheUrl(key))
    return hit ?? null
  }

  async cachePut(key: string, r: Response): Promise<void> {
    await caches.default.put(cacheUrl(key), r)
  }

  async cacheSize(): Promise<number | null> {
    return null // The edge cache does not report its size, and does not need to.
  }
}

const cacheUrl = (key: string) => new Request(`https://slideshow.cache/${key}`)
