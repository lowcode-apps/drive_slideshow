# Drive-to-TV slideshow — design

26 Dec 2026 · @Jagankumar

## Goal and constraints

Play the 54 GB Google Drive library on the 65-inch Samsung TV as a hands-off slideshow, streamed on demand, with the MacBook Pro as the controller. v1 plays photos only; videos follow in v2.

| Device | Role in v1 |
| --- | --- |
| Google Drive, 54 GB | Source of truth; nothing is copied out in bulk |
| MacBook Pro (M5, 24 GB) | Runs the slideshow server and the player; sends the picture to the TV |
| Samsung S23 | Produces the photos and videos; an optional remote control in v2 |
| Samsung Smart TV | Display over AirPlay 2 (2025 model, 65-inch; mirroring arrives at 1080p) |

Hard constraints

- Stream on demand: only the items being shown are fetched; the local cache is capped (2 GB by default).
- Read-only access to Drive.
- Hands-off: runs a 4-hour evening without being touched, and survives a Wi-Fi hiccup or a Google token expiry.
- Set up once, then one command to start.

Assumptions to confirm (see Decisions needed)

- Files come from the S23 camera: JPEG photos named YYYYMMDD\_HHMMSS.jpg, MP4 videos in H.264 unless the camera’s High efficiency setting is on (HEVC).
- Roughly 9,000 to 10,000 photos and 1 to 2 hours of video (54 GB at about 4 MB per photo and about 130 MB per minute of 1080p video).
- Mac and TV share the home Wi-Fi.

## Display path: AirPlay first, TV browser as the upgrade

AirPlay 2 mirroring is the v1 path: the TV is a 2025 Samsung with native AirPlay 2, and the Mac will sit next to it. If you later want the Mac out of the room, the TV’s own browser can run the player straight from the Mac’s server (v2).

| Path | How it works | Needs | Pros | Cons |
| --- | --- | --- | --- | --- |
| A. AirPlay 2 mirroring (v1) | Mac Screen Mirroring to the TV; player full-screen in Safari or Chrome | Samsung TV 2018 or newer, same Wi-Fi | Zero code; audio comes along; Safari plays HEVC natively | Mac stays awake and in the room; mirroring tops out at 1080p |
| B. TV browser runs the player (v2) | TV’s Internet app opens http://mac.local:8080/play | Server bound to the LAN; a Tizen browser test | Mac anywhere on the LAN with the lid closed; TV renders at native resolution | Tizen’s browser is an old Chromium build: HEVC playback and newer JS need a spike; no keyboard, so the phone remote becomes required |
| C. HDMI cable | TV as a second display, player on it | USB-C to HDMI | Any TV, 4K, no network dependence for the picture | Cable across the room; Mac in the room |
| D. Phone Smart View | S23 mirrors to the TV and runs the player in its browser | Samsung Smart View | No Mac needed | Battery and heat; no cache; not a primary path |

Chromecast is out: Samsung Tizen TVs have no Chromecast receiver, so Chrome’s Cast button will not find the TV. Miracast (Smart View) works from Android, not from macOS.

## Architecture

![Diagram: One local server on the Mac streams Drive to the TV; the browser only plays (Drive to TV slideshow · 1 server on the Mac, 2 display paths)](images/chart-026bbd9dc7cdcd21.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Google Drive, 54 GB
  + Drive API v3 · files.list for metadata, never file bytes
  + Resized thumbnails (=s1920) · alt=media with Range for video
+ MacBook Pro M5 (controller)
  + Slideshow server (Node, port 8080) (highlighted) · OAuth code flow, token refresh every hour · Recursive index of photos and videos · Proxy: JPEG at TV width, video with Range · LRU disk cache, config, WebSocket (v2)
  + Local store · token.json (mode 0600) · config.json, index.json · cache/ LRU up to 2 GB
  + Player page /play (full-screen browser)
    + Prefetch 2 ahead · 10 s per photo · 600 ms cross-fade · videos to the end
    + Keys: space, arrows, R order, M mute, I info, F full-screen · Wake Lock
+ Samsung Smart TV · Shows the mirrored player at 1080p · v2: its own browser opens /play directly
+ Samsung S23
  + Remote page (v2)
  + pause · next · order
+ Google Drive, 54 GB → Slideshow server (Node, port 8080): HTTPS · OAuth refresh token · scope drive.readonly
+ Slideshow server (Node, port 8080) ↔ Local store
+ Slideshow server (Node, port 8080) → Player page /play (full-screen browser): http://localhost:8080 · /api/playlist · /media/:id
+ Player page /play (full-screen browser) → Samsung Smart TV
+ Samsung S23 ⇢ MacBook Pro M5 (controller): AirPlay 2 mirroring (v1) · HDMI as fallback · WebSocket (v2)

Solid arrows are v1, dashed are v2. The browser never talks to Google: every byte goes through the local server, which holds the token and the cache.

## Components

One Node process on the Mac does everything; the browser is only a player.

| Component | Runs on | Responsibility |
| --- | --- | --- |
| Slideshow server (Node 20, TypeScript, Fastify) | Mac, port 8080 | Google OAuth, Drive indexing, photo proxy (video Range proxy in v2), disk cache, config, WebSocket for the remote |
| Player page (/play) | Browser on the Mac (v1) or the TV’s browser (v2) | Full-screen playback, prefetch, transitions, keyboard controls, wake lock |
| Setup page (/) | Browser on the Mac | Sign in, pick the folder, set interval and order, trigger a re-index, show stats |
| Remote page (/remote), v2 | S23 browser | Pause, next, previous, random or chronological, show info |
| Local store | \~/.drive-slideshow/ | token.json (mode 0600), config.json, index.json, cache/ (LRU, capped) |
| Google Drive API v3 | Google | files.list for metadata, thumbnail endpoint for resized photos, files.get?alt=media for video bytes |

Why not browser-only, as first proposed: the browser token flow (Google Identity Services) has no silent refresh, so a slideshow would pop a consent window about every hour; and a video element cannot send an Authorization header, so each video would have to be downloaded whole before it plays. A small local server fixes both and makes the TV-browser option possible later. Python with FastAPI would do the job equally well; Node keeps one language with the player.

## Google Drive access

Authorization-code flow with a refresh token stored on the Mac, scope drive.readonly.

1. Create a Google Cloud project (a personal Gmail is fine), enable the Drive API, and create an OAuth client of type Desktop app (or Web, with redirect http://localhost:8080/oauth/callback).
2. Consent screen: user type External, publishing status Testing, your own Gmail added as a test user. No verification is needed for personal use.
3. The server exchanges the code for access and refresh tokens, stores them in \~/.drive-slideshow/token.json with mode 0600, and refreshes the access token itself (1-hour lifetime).

Token lifetime: the account is a personal Gmail, so the consent screen stays in Testing and Google expires the refresh token after 7 days. The player then shows a Sign in again banner with the link and keeps playing cached items. Accepted for v1. Two ways to remove the weekly sign-in later, if it grates:

- A Google Workspace account with the consent screen set to Internal: no verification, no 7-day limit. Only works if the photos can live in that account.
- The non-restricted drive.file scope plus the Google Picker, with the app published. Spike first: whether a folder picked in the Picker grants access to its children. If not, this path is out.

Scope choice: drive.readonly is a restricted scope, so the app could never be published to the public without a security assessment; for a personal app in Testing that is irrelevant. drive.metadata.readonly is not enough because it cannot download file content.

## Media pipeline

Index metadata once with no file bytes, serve photos as Google-resized JPEGs, and cache a little. Videos are indexed from day one but only played from v2, so turning them on later is a config flip.

Indexing

1. Walk the chosen folder recursively with files.list: q = ‘\<folderId>’ in parents and trashed = false, pageSize 1000, fields id, name, mimeType, size, createdTime, imageMediaMetadata(time, width, height), videoMediaMetadata(durationMillis, width, height), hasThumbnail. About 10 calls per 10,000 files, well under a minute.
2. Keep image/\* and video/\*; drop everything else and any folder on the exclude list.
3. Chronological key: imageMediaMetadata.time (EXIF, YYYY:MM:DD HH:MM:SS), then a date in the file name (20240115\_123456), then createdTime.
4. Write index.json. Re-index on demand from the setup page; v2 uses changes.list with a saved page token for incremental updates.

Photos

- The server fetches Drive’s thumbnail for the file at the TV’s width (thumbnailLink with its size suffix changed to =s1920, or =s3840 for 4K). Google does the resize and the HEIC or RAW decode and applies EXIF rotation, so the player only ever sees JPEG.
- Thumbnail URLs are short-lived and need the access token; on a 403 the server re-reads the file’s metadata and retries once.
- Fallback: files.get?alt=media for the original when a file has no thumbnail.
- Disk cache: cache/\<id>-\<width>.jpg, LRU, capped at 2 GB (about 4,000 photos at 1080p). The next 2 items are fetched ahead of the player.

Videos (v2)

- GET /media/:id/video proxies files.get?alt=media and passes the Range header through, so the video element can seek and starts playing before the download finishes.
- No transcoding in v1. H.264 MP4 plays everywhere. HEVC (the S23’s High efficiency videos setting, 8K, and 4K 60 modes) plays in Safari and in Chrome on Apple silicon, but may not in the TV browser (path B). v2 fallback: ffmpeg transcode on the fly on the Mac.
- Optional per-clip cap (for example 60 s) and mute, both in config.
- Samsung Motion Photos are JPEGs with an embedded clip; treated as stills.

Load profile: one API call per item shown, about 6 per minute at a 10 s interval, against a default quota of 12,000 per minute. Bandwidth: about 0.5 MB per photo at 1080p, 2 to 6 MB/s while a video plays (v2).

## Playback behaviour

Photos show for 10 s with a 600 ms cross-fade; videos play to the end (or the configured cap), then the show continues.

- Order: random is a seeded shuffle with no repeats until every item has played; chronological runs oldest to newest. Both resume where they stopped after a restart.
- Prefetch: the next 2 items are loaded before they are due. A photo that has not arrived by its slot is skipped and retried later in the cycle, never shown as a blank.
- Fit: letterboxed on black, no cropping, portrait photos included. Ken Burns pan and zoom is a v3 option.
- Info overlay (toggle): date taken, folder, file name, position in the list.
- Keyboard on the Mac: Space pause or resume, Left and Right previous or next, R random or chronological, M mute, I info, F full-screen, Esc exit.
- Keep-awake: the player requests the browser Wake Lock, and the start script wraps the server in caffeinate -dims so the display and the AirPlay session stay up.
- Cursor hidden after 2 s without movement; no UI chrome on screen.
- Phone remote (v2): the /remote page on the S23 sends the same commands over WebSocket, and the player broadcasts the current item and state so the phone shows what is on screen.

## Local API and config

| Route | Purpose |
| --- | --- |
| GET / | Setup page |
| GET /play | Player page |
| GET /remote | Phone remote (v2) |
| GET /auth/google, GET /oauth/callback | Sign in; stores the refresh token |
| GET /api/status | Auth state, index size, last indexed, cache usage |
| POST /api/index | Rebuild the index for the configured folder |
| GET /api/playlist?order=random&seed=... | Ordered item ids with type, taken time, width, height, duration |
| GET /media/:id/photo?w=1920 | Resized JPEG via the Drive thumbnail, cached |
| GET /media/:id/video | Video bytes with Range passthrough |
| GET and PUT /api/config | Read and change settings |
| WS /ws | Player state and remote commands (v2) |

config.json defaults:

```json
{
  "folderId": "",
  "exclude": ["Screenshots", "WhatsApp Images"],
  "intervalSec": 10,
  "transitionMs": 600,
  "order": "random",
  "loop": true,
  "includeVideos": true,
  "maxVideoSec": null,
  "muted": false,
  "targetWidth": 1920,
  "cacheGB": 2,
  "bind": "127.0.0.1",
  "port": 8080
}
```

bind stays 127.0.0.1 on the AirPlay path. The TV-browser path sets it to 0.0.0.0 and adds a per-install key to the player URL (/play?k=...) so nothing else on the LAN can browse the photos.

## Targets and failure handling

| Target | Value |
| --- | --- |
| Cold start to first photo | Under 5 s with an existing index |
| Full index of about 10,000 files | Under 60 s |
| Photo switch | No visible loading; next 2 items prefetched |
| Unattended run | 4 h without interaction |
| Local footprint | Cache up to 2 GB, index.json about 2 MB, nothing else downloaded |
| Drive API usage | About 6 calls per minute while playing, against a 12,000 per minute quota |

| Failure | Handling |
| --- | --- |
| Access token expired (hourly) | Server refreshes silently |
| Refresh token expired (7 days in Testing) or revoked | Player shows a Sign in again banner with the link; cached items keep playing |
| Drive 429 or 5xx | Exponential backoff, 3 attempts, then skip the item and log it |
| Photo not loaded by its slot | Skip to the next prefetched item; retry the missed one later in the cycle |
| Video stalls for more than 15 s | Skip to the next item |
| Wi-Fi drop | Player keeps the current item on screen and retries; server reconnects on the next request |
| Mac sleeps or lid closed | caffeinate prevents it on the AirPlay path; on the TV-browser path the Mac runs closed on power |
| TV loses AirPlay | Reconnect from the Mac; player state is unaffected |

Logging: one line per item served and per error in \~/.drive-slideshow/log, rotated at 10 MB.

## Trade-offs and what to revisit

| Decision | Chosen | Alternative | Why, and when to revisit |
| --- | --- | --- | --- |
| Where auth lives | Local Node server with a refresh token | Browser-only with the GIS token client | Browser-only pops a consent window every hour and cannot stream video with auth headers. Not worth revisiting. |
| Photo source | Drive-resized thumbnails (JPEG) | Original bytes | Thumbnails are small, pre-rotated and format-proof (HEIC, RAW). Revisit if a 4K TV looks soft: serve originals under 25 MB when targetWidth is 3840. |
| Index store | index.json | SQLite | JSON is enough below about 50,000 items; move to SQLite if you add search or several libraries. |
| Video | Pass-through, no transcode | ffmpeg on the fly | Avoids CPU and complexity. Revisit if HEVC clips fail on the chosen display path. |
| Display | AirPlay mirroring | TV browser | Zero code now. The TV browser gives native resolution and frees the Mac, after a Tizen spike. |
| Drive access | Drive API | Google Drive for Desktop mount plus a local server | The mount needs no OAuth code at all, but reading EXIF for ordering would download every file, ordering would fall back to file names, and HEIC decode would be local. Plan B if the 7-day re-login becomes a nuisance. |
| Scope | drive.readonly (restricted) | drive.file plus the Picker | Only matters if the app is ever published. Spike the Picker’s folder behaviour first. |

## Build plan

Three evenings to a usable v1. The spike comes first because it settles the two unknowns: thumbnail auth and HEVC on the chosen display path.

1. Spike (1 evening): OAuth sign-in, list one folder, show 20 thumbnails at =s1920, play one video through the Range proxy, mirror to the TV over AirPlay. Confirm that thumbnail URLs need the token, that an HEVC clip plays, and that AirPlay carries the audio.
2. v1 (2 evenings): recursive index, playlist with random and chronological order, player page with prefetch and cross-fade, keyboard controls, wake lock, caffeinate start script, LRU disk cache, setup page, Sign in again banner, logging.
3. v2: phone remote over WebSocket, LAN bind with a URL key, TV-browser mode after a Tizen test, incremental index via changes.list, exclude list on the setup page, info overlay.
4. v3 (optional): Ken Burns, on-the-fly transcode, several folders as albums, launchd service with a menu-bar start and stop.

Repo layout: drive-slideshow/ with server/ (auth.ts, drive.ts, index.ts, media.ts, cache.ts, config.ts, ws.ts), web/ (setup.html, play.html, remote.html, player.ts), scripts/start.sh (caffeinate plus node), README. About 800 lines for v1.

## Decisions needed before build

The first four answers change the design; the rest have defaults that stand unless changed.

| # | Question | Why it matters | Default if unanswered |
| --- | --- | --- | --- |
| 1 | Samsung TV model or year (for example Crystal UHD 2022, QLED Q80 2019)? | AirPlay 2 needs 2018 or newer; older TVs go HDMI or TV browser | AirPlay, HDMI as fallback |
| 2 | Is the Drive a personal Gmail or a Google Workspace account? My Drive or a Shared Drive? | Workspace Internal removes the weekly re-login; a Shared Drive changes the list query | Personal Gmail, My Drive, 7-day re-login accepted |
| 3 | Videos: include them? Is High efficiency videos (HEVC) on in the S23 camera? Any 4K or 8K clips? Full length or capped? Sound on? | Decides the HEVC spike and the cap and mute defaults | Include, H.264 assumed, full length, sound on |
| 4 | Where will the Mac sit: next to the TV (AirPlay) or elsewhere on the LAN (TV browser)? | Chooses path A or B and whether v2 needs the LAN bind | Next to the TV |
| 5 | TV resolution: 1080p or 4K? | Thumbnail width 1920 or 3840; cache size | 1920 |
| 6 | Drive layout: one root folder with subfolders? Folders to exclude (Screenshots, WhatsApp, documents)? Rough file count? | Index scope and the exclude list | Whole chosen folder; Screenshots and WhatsApp Images excluded |
| 7 | Controller: is the Mac keyboard enough for v1, or is the phone remote a must-have? | Moves the WebSocket remote into v1 | Keyboard in v1, phone in v2 |
| 8 | Stack: Node and TypeScript, or Python and FastAPI to match your Django work? | Server language | Node 20 and TypeScript |
| 9 | Start method: a terminal command, or a background service that is always ready? | launchd setup in v1 or v3 | npm start in a terminal |
| 10 | Any private subfolders in the same tree that must never appear on the TV? | Exclude list, or picking several folders instead of one root | None |
