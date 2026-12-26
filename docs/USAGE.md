# Usage guide

For the evening itself, once `docs/DEPLOY.md` has been done the one time.

## Starting a show

**On the TV** — Internet app → the bookmark → it starts playing. If a Cloudflare
login page appears first, the monthly session has lapsed: enter the PIN from your
email. Nothing else is needed; the player picks up within a minute of where it
stopped last time.

**Over AirPlay instead** — on the Mac, open `/play` in Safari, press `F`, then
Control Centre → Screen Mirroring → the TV. Set **Photo width** to 1920 on the
setup page first; mirroring only carries 1080p.

## Controls

Three ways to drive it, all doing the same things. The buttons appear along the
bottom whenever you move the pointer, touch the screen or press a key, and fade
away again after three seconds.

| Do this | On screen | TV remote | Keyboard |
| --- | --- | --- | --- |
| Pause / resume | ⏸ | **OK** | **Space** |
| Next photo | ⏭ | **▶** | **→** |
| Previous photo | ⏮ | **◀** | **←** |
| Show date, folder, file name | ⓘ | — | **I** |
| Full screen | ⛶ | — | **F** |
| Switch random ⇄ chronological | — | — | **R** |
| Leave full screen | — | — | **Esc** |

Pause holds the current photo indefinitely — the timer stops rather than slows,
so you can leave it on one picture all evening. **R** reshuffles, which means the
position resets; **←** and **→** keep their place in the existing order.

**On the TV**, the Samsung remote works two ways. Its D-pad arrows and **OK** act
directly, with no need to aim at anything. If you prefer the pointer, the buttons
are ordinary tap targets — one click to wake them, a second to press one, the same
as a phone.

Between interactions the cursor and the buttons both disappear, so an evening
nobody touches shows nothing but the photographs.

## The setup page

At `/` on the same URL. Everything saves immediately and applies to the next photo;
no restart.

| Setting | What it does |
| --- | --- |
| **Drive folder id** | The root of the library. From the folder's URL, after `/folders/` |
| **Excluded folder names** | Any subfolder with one of these names is skipped, along with everything inside it. Case does not matter |
| **Seconds per photo** | 10 by default. Below about 4 the cross-fade starts to feel rushed |
| **Cross-fade** | 600 ms. Set to 0 for hard cuts |
| **Order** | Random is a shuffle with no repeats until everything has played. Chronological runs oldest to newest |
| **Photo width** | 3840 for the TV browser, 1920 for AirPlay, 1280 on a slow connection |
| **Disk cache cap** | Mac mode only. Cloudflare uses its own edge cache with a one-day lifetime |

**Re-index now** re-walks the folder. You need it after moving or deleting things
in Drive; new photos are picked up on their own by the nightly 03:00 UTC run.

## Things that will happen

**A yellow bar says sign-in has expired.** Once a week, by design — the app is in
Google's "Testing" state and refresh tokens last seven days there. The show keeps
playing from cache underneath the bar. Tap **Sign in again** from any browser,
your phone included; the TV does not need to be involved. `design/PLAN.md` lists
the two ways to remove this for good if it starts to grate.

**A photo is skipped.** If one has not arrived by its turn the player moves on
rather than showing a blank, and tries it again on the next pass through the
playlist. Nothing to do.

**The TV closes the browser.** Reopen the bookmark. Position is saved server-side
about once a minute, so you lose at most a minute of the sequence.

**Wi-Fi drops.** The current photo stays on screen and the player keeps retrying.
It resumes on its own when the connection returns.

**You added photos today and want them tonight.** Setup page → **Re-index now**.
Otherwise they appear after the nightly run.

## What this does not do yet

Videos play from v2 — they are indexed now, but `includeVideos` is off and the
video route returns "not implemented" on purpose. The phone remote (`/remote`)
is v2 as well. Ken Burns panning is v3. See the build plan in `design/PLAN.md`.

## Privacy, briefly

On Cloudflare, photos pass through and sit in Cloudflare's edge cache for a day,
and Cloudflare Access is what stops anyone else opening the URL. If that trade is
wrong for a particular library, run the same app in Mac mode (`npm run start:tv`)
and nothing leaves the house. Access to Drive is read-only in both modes — the
app holds the `drive.readonly` scope and cannot change or delete anything.
