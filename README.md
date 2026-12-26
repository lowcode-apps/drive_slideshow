# drive-slideshow

Plays a Google Drive photo library on a Samsung TV as a hands-off slideshow.
Nothing is copied out in bulk: the server streams each photo on demand as a
Google-resized JPEG, and the browser is only a player.

One Hono app runs in two places from the same source — on **Cloudflare Workers**,
where the TV's own browser opens the URL and the Mac can stay off, or as a **Node
process on the Mac**, where nothing leaves the house and the picture reaches the
TV over AirPlay.

v1 is photos only. Videos are indexed from day one and play from v2.

## Quick start

```bash
npm install
npx wrangler kv namespace create KV    # paste the id into wrangler.toml
npx wrangler deploy                    # note the URL it prints
```

Then follow **[docs/DEPLOY.md](docs/DEPLOY.md)** — Google Cloud credentials, the
secrets, and the Cloudflare Access gate, in the order they have to happen.

Running it day to day: **[docs/USAGE.md](docs/USAGE.md)**.

## Mac mode

```bash
cp .dev.vars.example .dev.vars   # client id and secret
npm run start:tv                 # caffeinate + server on :8080
```

## Layout

```
src/
  app.ts          every route, shared by both modes
  worker.ts       Cloudflare entry (fetch + nightly cron)
  node.ts         Mac entry
  auth.ts         Google OAuth: code exchange, refresh, expiry
  drive.ts        Drive API v3 client
  indexer.ts      recursive walk -> index entries
  playlist.ts     seeded shuffle and chronological order
  media.ts        photo proxy: cache -> thumbnail -> original
  store.ts        the Store interface + AES-GCM helpers
  store-kv.ts     Cloudflare: KV + edge cache
  store-file.ts   Mac: ~/.drive-slideshow + LRU disk cache
public/           setup page, player, plain-JS client code
design/           PLAN.md (what and why), IMPLEMENTATION.md (how)
```

`src/app.ts` and everything it imports uses Web-standard APIs only. Node builtins
live in `store-file.ts` and `node.ts`; Cloudflare globals live in `store-kv.ts`
and `worker.ts`. That is what keeps the two modes from drifting apart.

## Scripts

| | |
| --- | --- |
| `npm run dev` | Worker locally via wrangler |
| `npm run deploy` | deploy to Cloudflare |
| `npm start` | Mac mode on :8080 |
| `npm run start:tv` | Mac mode wrapped in `caffeinate` |
| `npm run typecheck` | `tsc --noEmit` |
