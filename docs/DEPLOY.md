# Deployment guide

Start to finish, roughly 45 minutes the first time. Steps 1 and 2 have to happen
in this order: Google needs the real Worker URL before it will accept a redirect,
and you only know that URL once the Worker is deployed.

If you would rather not use Cloudflare at all, skip to [Part 6](#part-6--mac-mode-no-cloudflare).

---

## Part 0 — what you need

| | |
| --- | --- |
| Node | 20 or newer (`node -v`) |
| A Google account | the one whose Drive holds the photos |
| A Cloudflare account | the free plan is enough |
| The TV | on the same internet connection, any network |

```bash
git clone <this repo> && cd drive_slideshow
npm install
npx wrangler login     # opens a browser, authorises the CLI
```

> **If `npm install` fails with `EACCES` on `~/.npm`** — an old npm left root-owned
> files in the cache. Fix it once with `sudo chown -R $(id -u):$(id -g) ~/.npm`.

---

## Part 1 — deploy an empty Worker, to learn its URL

Create the KV namespace that holds the token, config and index:

```bash
npx wrangler kv namespace create KV
```

It prints something like `id = "8f3c…"`. Paste that into `wrangler.toml`, replacing
`PASTE_KV_NAMESPACE_ID_HERE`.

Now deploy:

```bash
npx wrangler deploy
```

The output ends with your URL — something like
`https://drive-slideshow.<your-subdomain>.workers.dev`. **Write it down**; the next
two parts both need it. Opening it now gives you the setup page with everything
switched off, which is the expected state.

---

## Part 2 — Google Cloud

1. **Project** — <https://console.cloud.google.com/projectcreate>. Any name.
2. **Enable the Drive API** — APIs & Services → Library → "Google Drive API" → Enable.
3. **Consent screen** — APIs & Services → OAuth consent screen:
   - User type **External**, then Create.
   - App name, your email as support email and developer contact. Save.
   - Scopes: Add → filter for `drive.readonly` → tick
     `.../auth/drive.readonly` → Update → Save.
   - **Test users: Add users → your own Gmail.** Miss this and every sign-in
     fails with "access blocked".
   - Leave publishing status as **Testing**.
4. **OAuth client** — Credentials → Create credentials → OAuth client ID:
   - Application type **Web application**.
   - Authorised redirect URIs, add **both**:
     ```
     https://drive-slideshow.<your-subdomain>.workers.dev/oauth/callback
     http://localhost:8080/oauth/callback
     ```
   - Create. Copy the **client ID** and **client secret**.

Google rejects wildcards here, so the first URI has to be the exact host from Part 1.

---

## Part 3 — secrets, then deploy for real

```bash
# Public, so it goes in wrangler.toml under [vars]:
#   GOOGLE_CLIENT_ID = "1234-abc.apps.googleusercontent.com"

npx wrangler secret put GOOGLE_CLIENT_SECRET     # paste the secret

# 32 random bytes that encrypt the refresh token at rest in KV.
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npx wrangler secret put TOKEN_KEY                # paste the output above
```

Put the client **id** (not the secret) into `wrangler.toml`:

```toml
[vars]
GOOGLE_CLIENT_ID = "1234-abc.apps.googleusercontent.com"
```

Then redeploy:

```bash
npx wrangler deploy
```

> Keep `TOKEN_KEY` somewhere safe. Changing it does not break anything badly —
> the stored token simply stops decrypting and you sign in again — but there is
> no way to recover the old one.

---

## Part 4 — put a login gate in front of it

Right now anyone with the URL can see the photos. Fix that before indexing.

1. Cloudflare dashboard → **Zero Trust** → Access → Applications → **Add an application**
   → **Self-hosted**.
2. Application name: `slideshow`. Session duration: **1 month** (this is what stops
   the TV asking for a PIN every evening).
3. Public hostname: your `workers.dev` hostname, path left empty so the whole app
   is covered.
4. Policy: name it `me`, action **Allow**, include **Emails** → your address.
5. Save. Open the URL again — you should get a Cloudflare login page that emails
   you a one-time PIN.

> **Try this on the TV before going further.** Typing a PIN with a TV remote is
> the one step that might sink the whole TV-browser plan. If it is unbearable,
> see "Decision 7" in `design/PLAN.md` — a key in the URL is the alternative.

---

## Part 5 — first run

1. Open the Worker URL in a browser on your Mac or phone. Sign in with the PIN.
2. **Sign in with Google** → choose the account → you will see an "unverified app"
   warning, because the consent screen is in Testing. Advanced → Go to … (unsafe).
   That warning is expected and correct for a personal app.
3. Back on the setup page, **Google** should read *signed in*.
4. **Drive folder id** — open the folder in Drive. The URL is
   `https://drive.google.com/drive/folders/1AbC…`; copy the part after `/folders/`.
5. Adjust **Excluded folder names** if you want (default: Screenshots, WhatsApp Images).
6. **Save**, then **Re-index now**. About a minute for 10,000 files. The note
   underneath tells you how many photos, videos and folders it found.
7. **Open the player.**

A Cron Trigger re-indexes at 03:00 UTC nightly, so new photos appear on their own.

---

## Part 6 — the TV

1. On the TV, open the **Internet** app.
2. Go to `https://drive-slideshow.<your-subdomain>.workers.dev/play`.
3. Sign in with the emailed PIN (once a month).
4. Turn off the screensaver and auto power-off: Settings → General → System Manager
   → Eco/Power saving. Otherwise the TV blanks itself mid-show.
5. Bookmark the URL so the next evening is two clicks.

**If the TV browser cannot cope** — it is an older Chromium build and this is the
one real unknown in the design — fall back to AirPlay: open `/play` in Safari on
the Mac, press `F` for full screen, then Control Centre → Screen Mirroring → the TV.
Set **Photo width** to 1920 on the setup page when you do, since mirroring only
carries 1080p and 3840 would be wasted bytes.

---

## Part 7 — Mac mode (no Cloudflare)

The same code runs locally. Nothing leaves the house, and there is no login gate
because it only listens on localhost.

```bash
cp .dev.vars.example .dev.vars     # fill in client id and secret
npm run start:tv                   # caffeinate + the server, port 8080
```

Open <http://localhost:8080>, sign in, pick the folder, re-index, open the player,
then mirror to the TV over AirPlay. State lives in `~/.drive-slideshow/`
(`token.json` at mode 0600, `config.json`, `index.json`, and a 2 GB LRU `cache/`).

`npm start` runs it without `caffeinate` if you do not want the Mac kept awake.

---

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `redirect_uri_mismatch` | The URI in Google does not match the host you opened | Copy it character for character from the browser's address bar, including `https://` |
| "Access blocked: app not verified" | Your Gmail is not a test user | OAuth consent screen → Test users → add it |
| Re-index fails with a wall of JSON mentioning `SERVICE_DISABLED` | The Drive API was never enabled on the project — sign-in works regardless, so it is easy to miss | Open the `activationUrl` in the error, press **Enable**, wait a minute, re-index. See `bugs/001` |
| "Google returned no refresh token" | A repeat authorisation without `prompt=consent` | Revoke at <https://myaccount.google.com/permissions> and sign in again |
| Setup says *signed out* after a week | The 7-day Testing expiry — expected | Click **Sign in again**. The show keeps playing meanwhile |
| Player: "No index yet" | Folder not set, or never indexed | Setup page → folder id → Save → Re-index now |
| Photos reload every time, slowly | `workers.dev` hosts are not fronted by Cloudflare's cache, so the photo cache does nothing | Put the Worker on a custom domain (Workers → Settings → Domains & Routes) |
| Worker CPU timeout while indexing | A very large library on the free plan's 10 ms limit | Workers Paid ($5/mo, 30 s CPU), or index from Mac mode once and let the nightly cron top it up |
| TV blanks after 20 minutes | TV screensaver | Settings → General → System Manager → Eco/Power saving, all off |
| Nothing in the logs | — | `npx wrangler tail` streams them live |
