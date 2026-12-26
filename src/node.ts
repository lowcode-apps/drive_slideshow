import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFileSync } from 'node:fs'

import { createApp, type Deps } from './app'
import { FileStore, STORE_DIR } from './store-file'

loadDevVars()

const store = new FileStore()
await store.init()

const deps: Deps = {
  store,
  creds: {
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  },
  mode: 'mac',
}

const app = createApp(() => deps)

// Registered after the API routes, so it only catches what they did not.
app.use(
  '/*',
  serveStatic({
    root: './public',
    rewriteRequestPath: (p) => (p === '/' ? '/index.html' : p === '/play' ? '/play.html' : p),
  }),
)

const port = Number(process.env.PORT ?? 8080)
// 127.0.0.1 on the AirPlay path. Set BIND=0.0.0.0 only with a key in the URL.
const hostname = process.env.BIND ?? '127.0.0.1'

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`drive-slideshow (mac mode) on http://${hostname}:${info.port}`)
  console.log(`store: ${STORE_DIR}`)
  if (!deps.creds.clientId) console.warn('GOOGLE_CLIENT_ID is not set — sign-in will fail.')
})

/** Reuse the same .dev.vars that `wrangler dev` reads, so there is one file. */
function loadDevVars() {
  try {
    for (const line of readFileSync('.dev.vars', 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // No .dev.vars; rely on the real environment.
  }
}
