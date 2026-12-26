/*
 * Slideshow player. Plain JavaScript on purpose: the TV's browser is an older
 * Chromium build and there is no bundler in the deploy path, so what is
 * written here is exactly what runs there.
 */
'use strict'

var $ = function (sel) { return document.querySelector(sel) }

var layers = [$('#layer-a'), $('#layer-b')]
var frontIndex = 0

var state = {
  items: [],
  cursor: 0,
  seed: 0,
  order: 'random',
  cfg: null,
  paused: false,
  infoOn: false,
  dirty: false,
}

var preload = new Map()   // playlist index -> Promise<HTMLImageElement|null>
var pending = null        // resolve() of the dwell currently in progress

/* --- small helpers ------------------------------------------------------ */

function getJSON(url, init) {
  return fetch(url, init).then(function (r) {
    if (!r.ok) { var e = new Error(String(r.status)); e.status = r.status; throw e }
    return r.json()
  })
}

function wrap(i) {
  var n = state.items.length
  return n ? ((i % n) + n) % n : 0
}

function photoUrl(item) {
  return '/media/' + encodeURIComponent(item.id) + '/photo?w=' + state.cfg.targetWidth
}

function loadImage(src) {
  return new Promise(function (resolve) {
    var img = new Image()
    img.onload = function () { resolve(img) }
    img.onerror = function () { resolve(null) }
    img.src = src
  })
}

function showMessage(text) {
  $('#message-text').textContent = text
  $('#message').classList.add('on')
}

var toastTimer = null
function toast(text) {
  var el = $('#toast')
  el.textContent = text
  el.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(function () { el.classList.remove('on') }, 900)
}

/* --- loading and prefetch ----------------------------------------------- */

function load(idx) {
  var item = state.items[idx]
  if (!item) return Promise.resolve(null)
  var p = preload.get(idx)
  if (!p) {
    p = loadImage(photoUrl(item))
    preload.set(idx, p)
  }
  return p
}

/** Fetch the next two before they are due, and forget what is far behind. */
function prefetch() {
  load(wrap(state.cursor + 1))
  load(wrap(state.cursor + 2))
  preload.forEach(function (_v, k) {
    var d = Math.abs(k - state.cursor)
    if (d > 4 && d < state.items.length - 4) preload.delete(k)
  })
}

/* --- display ------------------------------------------------------------ */

function show(img, item) {
  var back = layers[1 - frontIndex]
  var front = layers[frontIndex]
  back.src = img.src
  back.classList.add('front')
  front.classList.remove('front')
  frontIndex = 1 - frontIndex

  $('#ov-name').textContent = item.name
  $('#ov-meta').textContent =
    formatDate(item.takenAt) + ' · ' + item.folder +
    ' · ' + (state.cursor + 1) + ' of ' + state.items.length
}

function formatDate(iso) {
  var d = new Date(iso)
  if (isNaN(d.getTime())) return 'unknown date'
  return d.toISOString().slice(0, 10) + ' ' + d.toISOString().slice(11, 16)
}

/* --- the loop ----------------------------------------------------------- */

/** Resolves after ms of unpaused time, or at once when a key jumps the queue. */
function dwell(ms) {
  return new Promise(function (resolve) {
    var left = ms
    var step = 100
    pending = function (reason) { clearInterval(timer); pending = null; resolve(reason) }
    var timer = setInterval(function () {
      if (!state.paused) left -= step
      if (left <= 0) { clearInterval(timer); pending = null; resolve('done') }
    }, step)
  })
}

function jump(delta) {
  state.cursor = wrap(state.cursor + delta)
  state.dirty = true
  if (pending) pending('jump')
}

async function run() {
  for (;;) {
    if (!state.items.length) { await new Promise(function (r) { setTimeout(r, 5000) }); continue }

    var idx = state.cursor
    var item = state.items[idx]
    var img = await load(idx)

    if (img) {
      show(img, item)
      prefetch()
      var reason = await dwell(state.cfg.intervalSec * 1000)
      if (reason === 'jump') continue
    } else {
      // Never a blank frame: drop the failed attempt so the next pass round
      // the playlist retries it, and move on now.
      preload.delete(idx)
    }

    state.cursor = wrap(state.cursor + 1)
    state.dirty = true
  }
}

/* --- position, status, wake lock ---------------------------------------- */

/*
 * Flushed once a minute, not once an item. On the Cloudflare free plan KV
 * allows 1,000 writes a day and a 4-hour evening is ~1,440 items, so a write
 * per photo would stop working partway through the first evening. The cost of
 * the throttle is at most one minute of replay after a restart.
 */
function flushPosition(keepalive) {
  if (!state.dirty || !state.items.length) return
  state.dirty = false
  fetch('/api/position', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    keepalive: Boolean(keepalive),
    body: JSON.stringify({ seed: state.seed, cursor: state.cursor, order: state.order }),
  }).catch(function () { state.dirty = true })
}

function pollStatus() {
  getJSON('/api/status')
    .then(function (s) { $('#banner').classList.toggle('on', !s.signedIn) })
    .catch(function () {})
}

var wakeLock = null
function keepAwake() {
  if (!('wakeLock' in navigator)) return
  navigator.wakeLock.request('screen').then(
    function (lock) {
      wakeLock = lock
      lock.addEventListener('release', function () { wakeLock = null })
    },
    function () { /* Denied or unsupported; the TV's own sleep setting covers it. */ },
  )
}

/* --- input -------------------------------------------------------------- */

function togglePause() {
  state.paused = !state.paused
  document.body.classList.toggle('paused', state.paused)
  $('#ctl-play').setAttribute('aria-label', state.paused ? 'Resume' : 'Pause')
  toast(state.paused ? 'paused' : 'playing')
}

function toggleInfo() {
  state.infoOn = !state.infoOn
  $('#overlay').classList.toggle('on', state.infoOn)
  $('#ctl-info').classList.toggle('on', state.infoOn)
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else document.documentElement.requestFullscreen().catch(function () {})
}

async function toggleOrder() {
  state.order = state.order === 'random' ? 'chronological' : 'random'
  toast(state.order)
  await loadPlaylist(state.order, null)
  if (pending) pending('jump')
}

document.addEventListener('keydown', function (e) {
  switch (e.key) {
    case ' ':
    case 'Enter':                       // the TV remote's OK button
      e.preventDefault()
      togglePause()
      break
    case 'ArrowRight': jump(1); break
    case 'ArrowLeft': jump(-1); break
    case 'r': case 'R': toggleOrder(); break
    case 'i': case 'I': toggleInfo(); break
    case 'f': case 'F': toggleFullscreen(); break
    case 'm': case 'M': toast('mute is v2 (videos)'); break
    case 'Escape': if (document.fullscreenElement) document.exitFullscreen(); break
  }
})

var idleTimer = null
function noteActivity() {
  document.body.classList.remove('idle')
  clearTimeout(idleTimer)
  idleTimer = setTimeout(function () { document.body.classList.add('idle') }, 3000)
}
;['mousemove', 'pointerdown', 'touchstart', 'keydown'].forEach(function (evt) {
  document.addEventListener(evt, noteActivity, { passive: true })
})

/*
 * The buttons exist because the TV has no keyboard and the phone remote is v2.
 * Blurring after a click matters: a focused button would otherwise take the
 * remote's OK key as well as the global handler, and pause twice.
 */
function onTap(id, fn) {
  $(id).addEventListener('click', function (e) {
    e.preventDefault()
    e.currentTarget.blur()
    fn()
  })
}
onTap('#ctl-prev', function () { jump(-1) })
onTap('#ctl-play', togglePause)
onTap('#ctl-next', function () { jump(1) })
onTap('#ctl-info', toggleInfo)
onTap('#ctl-full', toggleFullscreen)

document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') flushPosition(true)
  else keepAwake()
})
window.addEventListener('pagehide', function () { flushPosition(true) })

/* --- boot --------------------------------------------------------------- */

async function loadPlaylist(order, seed) {
  var qs = '?order=' + encodeURIComponent(order)
  if (seed) qs += '&seed=' + encodeURIComponent(seed)
  var pl = await getJSON('/api/playlist' + qs)
  state.items = pl.items
  state.seed = pl.seed
  state.order = pl.order
  state.cfg = pl.config
  preload.clear()
  document.documentElement.style.setProperty('--fade', state.cfg.transitionMs + 'ms')
  return pl
}

async function boot() {
  try {
    state.cfg = await getJSON('/api/config')
  } catch (e) {
    showMessage('The server is not reachable.')
    return
  }

  var saved = null
  try { saved = await getJSON('/api/position') } catch (e) { /* none yet */ }

  try {
    await loadPlaylist(
      saved && saved.order ? saved.order : state.cfg.order,
      saved ? saved.seed : null,
    )
  } catch (e) {
    showMessage(
      e.status === 404
        ? 'No index yet. Pick a folder and run a re-index.'
        : 'Could not load the playlist (' + e.message + ').',
    )
    return
  }

  if (!state.items.length) {
    showMessage('The index has no photos in it.')
    return
  }

  state.cursor = saved && saved.seed === state.seed ? wrap(saved.cursor) : 0

  keepAwake()
  pollStatus()
  setInterval(pollStatus, 60000)
  setInterval(function () { flushPosition(false) }, 60000)
  noteActivity()

  run()
}

boot()
