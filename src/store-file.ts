import { constants } from 'node:fs'
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_CONFIG, mergeConfig } from './config'
import type { Store } from './store'
import type { Config, IndexEntry, IndexMeta, Position, TokenSet } from './types'

const DIR = process.env.SLIDESHOW_DIR ?? join(homedir(), '.drive-slideshow')
const CACHE_DIR = join(DIR, 'cache')

/**
 * Mac store: ~/.drive-slideshow. The token is written 0600 and left in plain
 * JSON — on a single-user machine the file mode is the control, and an
 * encryption key kept beside the ciphertext would only look like one.
 */
export class FileStore implements Store {
  private cacheBytes: number | null = null

  async init(): Promise<void> {
    await mkdir(CACHE_DIR, { recursive: true })
    this.cacheBytes = await this.measureCache()
  }

  async getToken(): Promise<TokenSet | null> {
    return this.readJson<TokenSet>('token.json')
  }

  async putToken(t: TokenSet): Promise<void> {
    await this.writeJson('token.json', t, 0o600)
  }

  async clearToken(): Promise<void> {
    await rm(join(DIR, 'token.json'), { force: true })
  }

  async getConfig(): Promise<Config> {
    const stored = await this.readJson<Partial<Config>>('config.json')
    return stored ? mergeConfig(DEFAULT_CONFIG, stored) : { ...DEFAULT_CONFIG }
  }

  async putConfig(c: Config): Promise<void> {
    await this.writeJson('config.json', c)
  }

  async getIndex(): Promise<IndexEntry[] | null> {
    return this.readJson<IndexEntry[]>('index.json')
  }

  async getIndexMeta(): Promise<IndexMeta | null> {
    return this.readJson<IndexMeta>('index-meta.json')
  }

  async putIndex(entries: IndexEntry[], indexedAt: string): Promise<void> {
    await this.writeJson('index.json', entries)
    await this.writeJson('index-meta.json', { indexedAt, itemCount: entries.length })
  }

  async getPosition(): Promise<Position | null> {
    return this.readJson<Position>('position.json')
  }

  async putPosition(p: Position): Promise<void> {
    await this.writeJson('position.json', p)
  }

  async cacheGet(key: string): Promise<Response | null> {
    const path = this.cachePath(key)
    try {
      await access(path, constants.R_OK)
      const buf = await readFile(path)
      // Touching on read is what makes the eviction below least-recently-used
      // rather than least-recently-written.
      await writeFile(path, buf).catch(() => {})
      return new Response(new Uint8Array(buf), {
        headers: { 'content-type': 'image/jpeg', 'x-cache': 'hit' },
      })
    } catch {
      return null
    }
  }

  async cachePut(key: string, r: Response): Promise<void> {
    const body = new Uint8Array(await r.arrayBuffer())
    const path = this.cachePath(key)
    const tmp = `${path}.${Date.now()}.tmp`
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(tmp, body)
    await rename(tmp, path)
    this.cacheBytes = (this.cacheBytes ?? (await this.measureCache())) + body.byteLength
    await this.evictIfNeeded()
  }

  async cacheSize(): Promise<number | null> {
    if (this.cacheBytes === null) this.cacheBytes = await this.measureCache()
    return this.cacheBytes
  }

  /* --- internals --------------------------------------------------------- */

  private cachePath(key: string) {
    return join(CACHE_DIR, `${key.replace(/\//g, '-')}.jpg`)
  }

  private async measureCache(): Promise<number> {
    try {
      const names = await readdir(CACHE_DIR)
      let total = 0
      for (const n of names) total += (await stat(join(CACHE_DIR, n))).size
      return total
    } catch {
      return 0
    }
  }

  private async evictIfNeeded(): Promise<void> {
    const cfg = await this.getConfig()
    const cap = cfg.cacheGB * 1024 ** 3
    if (cap <= 0 || (this.cacheBytes ?? 0) <= cap) return

    const names = await readdir(CACHE_DIR)
    const files = await Promise.all(
      names.map(async (n) => {
        const s = await stat(join(CACHE_DIR, n))
        return { path: join(CACHE_DIR, n), size: s.size, mtime: s.mtimeMs }
      }),
    )
    files.sort((a, b) => a.mtime - b.mtime)

    let total = this.cacheBytes ?? 0
    for (const f of files) {
      if (total <= cap * 0.9) break // Drop to 90% so eviction is not every put.
      await rm(f.path, { force: true })
      total -= f.size
    }
    this.cacheBytes = total
  }

  private async readJson<T>(name: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(DIR, name), 'utf8')) as T
    } catch {
      return null
    }
  }

  private async writeJson(name: string, value: unknown, mode = 0o644): Promise<void> {
    await mkdir(DIR, { recursive: true })
    const path = join(DIR, name)
    const tmp = `${path}.tmp`
    await writeFile(tmp, JSON.stringify(value, null, 2), { mode })
    await rename(tmp, path)
  }
}

export const STORE_DIR = DIR
