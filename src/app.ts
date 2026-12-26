import { Hono } from 'hono'

import { AuthError, accessToken, authUrl, exchangeCode } from './auth'
import { mergeConfig } from './config'
import { buildIndex } from './indexer'
import { photoResponse } from './media'
import { orderItems, playable } from './playlist'
import type { Store } from './store'
import type { Config, Credentials, Position } from './types'

export interface Deps {
  store: Store
  creds: Credentials
  mode: 'cloudflare' | 'mac'
}

type Env = { Variables: { deps: Deps } }

/** Best-effort guard against two re-index runs at once. */
let indexing = false

export function createApp(resolve: (env: unknown) => Deps | Promise<Deps>) {
  const app = new Hono<Env>()

  app.use('*', async (c, next) => {
    c.set('deps', await resolve(c.env))
    await next()
  })

  const redirectUri = (url: string) => `${new URL(url).origin}/oauth/callback`

  /* --- auth ------------------------------------------------------------- */

  app.get('/auth/google', (c) => {
    const { creds } = c.get('deps')
    if (!creds.clientId || !creds.clientSecret) {
      return c.text('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set.', 500)
    }
    return c.redirect(authUrl(creds, redirectUri(c.req.url)))
  })

  app.get('/oauth/callback', async (c) => {
    const { store, creds } = c.get('deps')
    const code = c.req.query('code')
    const error = c.req.query('error')
    if (error) return c.text(`Google refused the sign-in: ${error}`, 400)
    if (!code) return c.text('No code in the callback.', 400)
    try {
      await store.putToken(await exchangeCode(creds, code, redirectUri(c.req.url)))
      return c.redirect('/?signedin=1')
    } catch (e) {
      return c.text(String(e instanceof Error ? e.message : e), 502)
    }
  })

  /* --- status and config ------------------------------------------------ */

  app.get('/api/status', async (c) => {
    const { store, mode } = c.get('deps')
    const [meta, cfg, cacheBytes] = await Promise.all([
      store.getIndexMeta(),
      store.getConfig(),
      store.cacheSize(),
    ])
    let signedIn = false
    let expiresAt: number | null = null
    try {
      await accessToken(store, c.get('deps').creds)
      signedIn = true
      expiresAt = (await store.getToken())?.expiresAt ?? null
    } catch {
      signedIn = false
    }
    return c.json({
      mode,
      signedIn,
      expiresAt,
      indexing,
      itemCount: meta?.itemCount ?? 0,
      indexedAt: meta?.indexedAt ?? null,
      cacheBytes,
      folderId: cfg.folderId,
    })
  })

  app.get('/api/config', async (c) => c.json(await c.get('deps').store.getConfig()))

  app.put('/api/config', async (c) => {
    const { store } = c.get('deps')
    const patch = (await c.req.json().catch(() => ({}))) as Partial<Config>
    const next = mergeConfig(await store.getConfig(), patch)
    await store.putConfig(next)
    return c.json(next)
  })

  /* --- index ------------------------------------------------------------ */

  app.post('/api/index', async (c) => {
    const { store, creds } = c.get('deps')
    if (indexing) return c.json({ error: 'already running' }, 409)
    indexing = true
    try {
      const cfg = await store.getConfig()
      if (!cfg.folderId) return c.json({ error: 'Set a folder first.' }, 400)
      const token = await accessToken(store, creds)
      const result = await buildIndex(token, cfg)
      const indexedAt = new Date().toISOString()
      await store.putIndex(result.entries, indexedAt)
      return c.json({
        itemCount: result.entries.length,
        photos: result.entries.filter((e) => e.kind === 'photo').length,
        videos: result.entries.filter((e) => e.kind === 'video').length,
        folders: result.folders,
        skipped: result.skipped,
        indexedAt,
      })
    } catch (e) {
      return authAwareError(c, e)
    } finally {
      indexing = false
    }
  })

  /* --- playlist and position -------------------------------------------- */

  app.get('/api/playlist', async (c) => {
    const { store } = c.get('deps')
    const cfg = await store.getConfig()
    const entries = await store.getIndex()
    if (!entries) return c.json({ error: 'No index yet. Run a re-index from the setup page.' }, 404)

    const order = c.req.query('order') === 'chronological' ? 'chronological' : cfg.order
    const seedParam = Number(c.req.query('seed'))
    const seed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam : Date.now() % 2 ** 31

    return c.json({ seed, order, config: cfg, items: orderItems(playable(entries, cfg), order, seed) })
  })

  app.get('/api/position', async (c) => c.json((await c.get('deps').store.getPosition()) ?? null))

  app.put('/api/position', async (c) => {
    const { store } = c.get('deps')
    const p = (await c.req.json().catch(() => null)) as Position | null
    if (!p || !Number.isFinite(p.cursor) || !Number.isFinite(p.seed)) {
      return c.json({ error: 'bad position' }, 400)
    }
    await store.putPosition({
      seed: Math.floor(p.seed),
      cursor: Math.max(0, Math.floor(p.cursor)),
      order: p.order === 'chronological' ? 'chronological' : 'random',
    })
    return c.json({ ok: true })
  })

  /* --- media ------------------------------------------------------------ */

  app.get('/media/:id/photo', async (c) => {
    const { store, creds } = c.get('deps')
    const id = c.req.param('id')
    const cfg = await store.getConfig()
    const width = clampWidth(Number(c.req.query('w')) || cfg.targetWidth)

    const entries = await store.getIndex()
    const entry = entries?.find((e) => e.id === id)
    if (!entry) return c.text('Not in the index.', 404)

    try {
      return await photoResponse(store, await accessToken(store, creds), entry, width)
    } catch (e) {
      return authAwareError(c, e)
    }
  })

  app.get('/media/:id/video', (c) =>
    c.json({ error: 'Videos are v2. Set includeVideos once the Range proxy ships.' }, 501),
  )

  return app
}

const clampWidth = (w: number) => Math.min(3840, Math.max(480, Math.round(w)))

/** An expired refresh token is a 401 so the player can raise the banner. */
function authAwareError(c: { json: (b: unknown, s?: never) => Response }, e: unknown): Response {
  if (e instanceof AuthError) {
    return new Response(JSON.stringify({ error: e.code, signedIn: false }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response(JSON.stringify({ error: String(e instanceof Error ? e.message : e) }), {
    status: 500,
    headers: { 'content-type': 'application/json' },
  })
}

/** Shared by the Worker's cron handler and the setup page's re-index button. */
export async function reindex(deps: Deps): Promise<number> {
  const cfg = await deps.store.getConfig()
  if (!cfg.folderId) return 0
  const token = await accessToken(deps.store, deps.creds)
  const result = await buildIndex(token, cfg)
  await deps.store.putIndex(result.entries, new Date().toISOString())
  return result.entries.length
}
