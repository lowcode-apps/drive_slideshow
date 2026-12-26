# Drive-to-TV slideshow — implementation

26 Dec 2026 · @Jagankumar

Companion to PLAN.md. PLAN.md says what is being built and why; this file says what to type. Where
the two disagree, PLAN.md wins and this file is stale.

Scope: v1, photos only, Hono on Cloudflare Workers with a Mac mode that runs the same code.

**Status, 26 Dec 2026.** Steps 1–6 are written and the code typechecks, serves and passes its
pure-function checks locally. Step 0, the spike, is the part that cannot be done from here: it needs
your Google and Cloudflare accounts and the TV. Deployment is `docs/DEPLOY.md`, day-to-day use is
`docs/USAGE.md`.

## Before the first line of code

| Step | What | Check it worked |
| --- | --- | --- |
| 1 | Node 20+, `npm i -g wrangler`, `wrangler login` | `wrangler whoami` names your account |
| 2 | Google Cloud project, Drive API enabled | Drive API shows Enabled in the console |
| 3 | OAuth consent screen: External, Testing, your Gmail as a test user | Your address is listed under Test users |
| 4 | OAuth client, type **Web application**, two redirects (see below) | Client id and secret in hand |
| 5 | Find the folder id: open the folder in Drive, take the last path segment of the URL | A 33-character id |
| 6 | TV: Settings → General → System Manager, turn off the screensaver and auto power-off | The set stays on with a static picture |

Redirect URIs to register on the OAuth client:

```
https://<app>.<subdomain>.workers.dev/oauth/callback
http://localhost:8080/oauth/callback
```

Deploy the Worker once (step 1 of the build order) before registering the first one — you need the
real hostname, and Google rejects wildcards.

## Repo layout

```
drive-slideshow/
  src/
    app.ts          Hono app: every route, mounted by both entry points
    worker.ts       Cloudflare entry — export default { fetch, scheduled }
    node.ts         Mac entry — @hono/node-server + caffeinate-friendly
    auth.ts         OAuth code exchange, refresh, "is the token alive" check
    drive.ts        Drive API v3 client: listChildren, sizedThumbnail, fetchOriginal
    indexer.ts      Recursive walk -> IndexEntry[], sort keys, exclude list
    playlist.ts     Seeded shuffle and chronological order
    media.ts        Photo proxy + cache lookup/populate
    store.ts        Store interface + the AES-GCM helpers
    store-kv.ts     KvStore — Cloudflare KV and the edge cache
    store-file.ts   FileStore — ~/.drive-slideshow and the LRU disk cache
    config.ts       Defaults, validation, merge
    types.ts        Shared types (below)
  public/
    index.html      Setup page
    setup.js        Setup page logic
    play.html       Player
    player.js       Player logic
    style.css
  docs/
    DEPLOY.md       Step by step, first time
    USAGE.md        Running an evening
  wrangler.toml
  scripts/start.sh  caffeinate -dims tsx src/node.ts
  package.json
  README.md
```

The only rule that keeps the two modes from drifting: **nothing outside `store-kv.ts`,
`store-file.ts`, `worker.ts` and `node.ts` may import a Node builtin or a Cloudflare global.**
`app.ts` and everything it pulls in uses `fetch`, `Request`, `Response`, `crypto` and `URL` only.

Two departures from the sketch above, both deliberate:

- **The store is three files, not one.** A top-level `import 'node:fs/promises'` in a module the
  Worker bundles breaks the build, so the two implementations cannot share a file with the
  interface. The split is what makes the rule above mechanical rather than a matter of care.
- **The player is plain JavaScript.** It was going to be TypeScript bundled to `player.js`. The
  target is an older Chromium on the TV and there is no bundler anywhere else in the deploy path —
  wrangler serves `public/` verbatim — so a build step would have bought typing at the cost of the
  one thing worth having here: what is written is exactly what runs on the TV.

## The store seam

Both modes implement one interface. Write it first; everything else depends on it.

```ts
export interface Store {
  getToken(): Promise<TokenSet | null>
  putToken(t: TokenSet): Promise<void>
  getConfig(): Promise<Config>
  putConfig(c: Config): Promise<void>
  getIndex(): Promise<IndexEntry[] | null>
  putIndex(e: IndexEntry[], indexedAt: string): Promise<void>
  getPosition(): Promise<Position | null>
  putPosition(p: Position): Promise<void>
  cacheGet(key: string): Promise<Response | null>
  cachePut(key: string, r: Response): Promise<void>
}
```

| | KvStore (Workers) | FileStore (Mac) |
| --- | --- | --- |
| token | KV key `token`, AES-GCM with `TOKEN_KEY` secret | `~/.drive-slideshow/token.json`, mode 0600 |
| config, index | KV keys `config`, `index` | files in the same directory |
| position | see the KV write budget below | `position.json` |
| cache | `caches.default`, key `https://cache/<id>/<w>`, 1-day TTL | `cache/<id>-<w>.jpg`, 2 GB LRU |

### KV write budget — read this before wiring the position

The Workers KV free plan allows **1,000 writes a day**, and repeated writes to one key are throttled
to about one a second. A 4-hour evening at 10 s a photo is ~1,440 position writes, so writing the
position on every item blows the daily budget in under three hours and then silently fails.

Do this instead: hold the position in the player, and flush it to the store **at most once every
60 s** and once on `visibilitychange`. That is ~240 writes for a 4-hour evening, comfortably inside
the budget, and costs at most one minute of replay after the TV kills the tab. `FileStore` has no
such limit, but keep the same throttle so the modes behave alike.

(Both this limit and the cache note below are from my knowledge, not from a live check — confirm
them on the spike evening before building on them.)

### Cache API needs a custom domain

Workers served from a `workers.dev` subdomain are not fronted by Cloudflare's cache, so
`caches.default.put()` is accepted and then does nothing. Every photo would be re-fetched from
Drive — correct output, but no caching, and the Drive call count goes up accordingly.

So a custom domain is not cosmetic. Either put the Worker on a domain you control, or accept an
uncached v1 and treat `cacheGet` as always-miss. Verify this on the spike: serve the same photo
twice and compare timings, or check `cf-cache-status`.

## Shared types

```ts
type MediaKind = 'photo' | 'video'

interface IndexEntry {
  id: string            // Drive file id
  name: string
  kind: MediaKind
  mimeType: string
  size: number
  takenAt: string       // ISO; EXIF time, else name-derived, else createdTime
  takenFrom: 'exif' | 'name' | 'created'   // kept for debugging bad ordering
  width?: number
  height?: number
  durationMs?: number   // video only
  hasThumbnail: boolean
  folder: string        // nearest parent name, for the info overlay
}

interface Config {
  folderId: string
  exclude: string[]
  intervalSec: number
  transitionMs: number
  order: 'random' | 'chronological'
  loop: boolean
  includeVideos: boolean      // false in v1
  maxVideoSec: number | null
  muted: boolean
  targetWidth: number         // 3840 TV browser, 1920 AirPlay
  cacheGB: number             // Mac mode only
}

interface Position { seed: number; cursor: number; order: Config['order'] }
interface TokenSet { access: string; refresh: string; expiresAt: number }
```

## Route contracts

| Route | Request | Response |
| --- | --- | --- |
| `GET /` | — | Setup page |
| `GET /play` | — | Player page |
| `GET /auth/google` | — | 302 to Google with `access_type=offline&prompt=consent` |
| `GET /oauth/callback` | `?code` | Exchanges, stores the token, 302 to `/` |
| `GET /api/status` | — | `{ signedIn, expiresAt, itemCount, indexedAt, cacheBytes?, mode }` |
| `POST /api/index` | — | `{ itemCount, indexedAt, skipped }`; 409 if one is already running |
| `GET /api/playlist` | `?order&seed` | `{ seed, order, items: IndexEntry[] }`, already ordered |
| `GET /media/:id/photo` | `?w` | `image/jpeg`, `Cache-Control: public, max-age=86400` |
| `GET/PUT /api/config` | `Config` | The merged `Config` |
| `GET/PUT /api/position` | `Position` | `Position` |

`access_type=offline` and `prompt=consent` both matter: without them Google returns no refresh token
on a repeat authorisation, and you get an hour of playback followed by a dead app.

## Build order

Each step ends with something you can look at. Do not start the next one until the check passes.

### Step 0 — spike (1 evening)

Throwaway code in a branch. It exists to kill four unknowns before they cost a rewrite.

1. `wrangler init`, a Hono route returning "hello", `wrangler deploy`. Put Cloudflare Access in
   front of it (Zero Trust → Access → Applications, email one-time PIN, your address only).
2. OAuth round trip against the deployed URL. Store the token in KV unencrypted for now.
3. `files.list` on the real folder, 20 entries, render `=s3840` thumbnails in a 2-second loop.
4. Open it on the **TV's browser** and on Safari on the Mac.

| Unknown | How to settle it | If it fails |
| --- | --- | --- |
| Does Google accept a `workers.dev` redirect? | Complete the round trip | Custom domain, now rather than later |
| Does the Tizen browser run `fetch`, CSS transitions, full-screen? | Watch the 20-photo loop on the TV | Path A (AirPlay) becomes v1; the TV browser moves to v2 |
| Is the Access PIN bearable on the TV remote? | Type one | Switch open decision 7 to a URL key |
| Do thumbnail URLs need the token, and does the cache work? | Fetch one with and without; serve one photo twice and compare | Plan for originals via `alt=media`; plan for a custom domain |

Also worth five minutes while you are in the console: pick a folder in the Google Picker with
`drive.file` scope and see whether its children are readable. A no closes that escape route from
the weekly sign-in for good, and it is better to know now.

### Step 1 — store, auth, config

`Store` interface, both implementations, `auth.ts` with refresh-on-expiry, `config.ts` with
defaults and validation. **Check:** `GET /api/status` returns `signedIn: true` on both Cloudflare
and `npm start`, and keeps returning it after the access token's hour is up.

### Step 2 — indexer

Recursive `files.list`, the three-tier `takenAt` fallback, exclude list, write to the store.
**Check:** `POST /api/index` on the real folder finishes under 60 s, the count is plausible, and
spot-checking five entries shows `takenFrom: 'exif'` for camera photos.

### Step 3 — photo proxy

`GET /media/:id/photo?w=` → cache lookup → Drive thumbnail → cache put → stream back. Retry once on
403 by re-reading the file metadata. **Check:** the route returns a correctly rotated JPEG for a
portrait photo and for a HEIC file.

### Step 4 — player

Two stacked `<img>` layers, cross-fade by opacity over `transitionMs`, `new Image()` prefetch of the
next 2, letterbox with `object-fit: contain` on black, Wake Lock, cursor hidden after 2 s, keys per
PLAN.md, throttled position flush. A photo that has not decoded by its slot is skipped and pushed
back into the cycle — never a blank frame.

**Check:** 30 minutes unattended on the TV with no blank frames, no visible load, and no scrollbars.

### Step 5 — setup page and the banner

Sign in, folder id, interval, order, re-index button, status counters. The "Sign in again" banner
appears when `/api/status` reports an expired refresh token, and the player keeps going on cached
items underneath it.

**Check:** revoke access in your Google account settings; the banner appears, the show continues,
and one visit to `/auth/google` from the phone restores it.

### Step 6 — Mac mode and the cron

`node.ts` with `@hono/node-server`, `scripts/start.sh` wrapping it in `caffeinate -dims`, nightly
re-index via a Cron Trigger. **Check:** `npm start`, mirror to the TV over AirPlay, same behaviour.

## Done, for v1

- A 4-hour evening on the TV with nobody touching anything.
- Mac powered off for the whole of it (Cloudflare mode).
- Nothing in the Drive account modified — confirm the scope really is `drive.readonly`.
- Both modes run the same `app.ts`.
- The weekly re-login is one visit from the phone, and the show does not stop while it is pending.

## Carried over, unanswered

Open decisions 1–7 in PLAN.md still stand. Two of them block Step 0 rather than Step 1: whether
Cloudflare is the host at all (decision 1), and whether you have a domain on it (decision 2) — and
the cache finding above turns decision 2 from a nicety into something that changes what v1 does.
