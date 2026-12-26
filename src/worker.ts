import { createApp, reindex, type Deps } from './app'
import { KvStore } from './store-kv'

export interface Bindings {
  KV: KVNamespace
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  /** 32 random bytes, base64. `wrangler secret put TOKEN_KEY`. */
  TOKEN_KEY: string
}

function depsFor(env: Bindings): Deps {
  return {
    store: new KvStore(env.KV, env.TOKEN_KEY),
    creds: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    mode: 'cloudflare',
  }
}

const app = createApp((env) => depsFor(env as Bindings))

export default {
  fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx)
  },

  /** Nightly re-index, so the show picks up new photos without anyone asking. */
  async scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(
      reindex(depsFor(env)).catch((e) => {
        console.error('scheduled reindex failed', e)
      }),
    )
  },
}
