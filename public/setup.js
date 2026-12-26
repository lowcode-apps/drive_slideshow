'use strict'

var $ = function (s) { return document.querySelector(s) }

function getJSON(url, init) {
  return fetch(url, init).then(function (r) {
    return r.json().then(function (body) {
      if (!r.ok) throw new Error(body && body.error ? body.error : String(r.status))
      return body
    })
  })
}

function human(bytes) {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes < 1024) return bytes + ' B'
  var units = ['KB', 'MB', 'GB']
  var v = bytes
  for (var i = 0; i < units.length; i++) {
    v /= 1024
    if (v < 1024) return v.toFixed(1) + ' ' + units[i]
  }
  return v.toFixed(1) + ' TB'
}

function refreshStatus() {
  return getJSON('/api/status').then(function (s) {
    $('#mode').textContent =
      s.mode === 'cloudflare' ? 'Running on Cloudflare Workers' : 'Running on the Mac'
    $('#st-auth').innerHTML = s.signedIn
      ? '<span class="ok">signed in</span>'
      : '<span class="bad">signed out — sign in again</span>'
    $('#btn-auth').textContent = s.signedIn ? 'Sign in again' : 'Sign in with Google'
    $('#st-count').textContent = s.itemCount ? s.itemCount.toLocaleString() : 'none yet'
    $('#st-when').textContent = s.indexedAt ? new Date(s.indexedAt).toLocaleString() : 'never'
    $('#st-cache').textContent = s.mode === 'cloudflare' ? 'Cloudflare edge, 1-day TTL' : human(s.cacheBytes)
    return s
  })
}

function loadConfig() {
  return getJSON('/api/config').then(function (c) {
    $('#folderId').value = c.folderId
    $('#exclude').value = c.exclude.join(', ')
    $('#intervalSec').value = c.intervalSec
    $('#transitionMs').value = c.transitionMs
    $('#order').value = c.order
    $('#targetWidth').value = String(c.targetWidth)
    $('#cacheGB').value = c.cacheGB
  })
}

$('#btn-save').addEventListener('click', function () {
  var patch = {
    folderId: $('#folderId').value.trim(),
    exclude: $('#exclude').value.split(',').map(function (s) { return s.trim() }).filter(Boolean),
    intervalSec: Number($('#intervalSec').value),
    transitionMs: Number($('#transitionMs').value),
    order: $('#order').value,
    targetWidth: Number($('#targetWidth').value),
    cacheGB: Number($('#cacheGB').value),
  }
  $('#save-note').textContent = 'saving…'
  getJSON('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
    .then(function () { $('#save-note').textContent = 'saved' })
    .catch(function (e) { $('#save-note').textContent = 'failed: ' + e.message })
})

$('#btn-index').addEventListener('click', function () {
  var btn = $('#btn-index')
  btn.disabled = true
  $('#index-note').textContent = 'Walking the folder. About a minute for 10,000 files…'
  getJSON('/api/index', { method: 'POST' })
    .then(function (r) {
      $('#index-note').textContent =
        r.itemCount.toLocaleString() + ' items (' + r.photos.toLocaleString() + ' photos, ' +
        r.videos.toLocaleString() + ' videos) across ' + r.folders + ' folders. ' +
        r.skipped.toLocaleString() + ' non-media files skipped.'
      return refreshStatus()
    })
    .catch(function (e) { $('#index-note').textContent = 'Failed: ' + e.message })
    .then(function () { btn.disabled = false })
})

if (new URLSearchParams(location.search).get('signedin')) {
  history.replaceState({}, '', '/')
}

loadConfig()
refreshStatus()
setInterval(refreshStatus, 15000)
