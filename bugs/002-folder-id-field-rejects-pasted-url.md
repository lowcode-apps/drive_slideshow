# 002 — Folder id field silently accepts a pasted Drive URL, then fails at index time

**Reported** 26 Dec 2026 · **Status** Open · **Severity** Medium (blocks first run; second setup
failure in a row traced to this one field)

## What happened

**Re-index now** failed with:

```
Failed: files.list failed: 404 { "error": { "code": 404, "message": "File not found: .",
"errors": [ { "message": "File not found: .", "domain": "global", "reason": "notFound",
"location": "fileId", "locationType": "parameter" } ] } }
```

## What it actually is

The stored config held a URL where an id was expected:

```json
"folderId": "https://drive.google.com/drive/folders/16D70-7pTISuXNXwU-Y39vJ6nUaTywhaz"
```

`listChildren` builds `q = '<folderId>' in parents` (`src/drive.ts:50`), so Drive was asked to
resolve the entire URL as a file id. `File not found: .` is Drive's own mangled echo of the path it
was given — the `.` is not something this app sent.

Opening the folder in Drive and copying the address bar is the obvious thing to do, and the field
takes it without complaint. Nothing says it is wrong until a re-index runs, and then the failure
names neither the field nor the value.

## Suggested fix

Three parts, in order of value:

1. **Accept a URL and extract the id** — `config.ts`, in `mergeConfig`, before the trim:

   ```ts
   const m = raw.match(/\/folders\/([A-Za-z0-9_-]+)/)
   out.folderId = (m ? m[1] : raw).trim()
   ```

   `/folders/<id>`, `?id=<id>` and a bare id all then work, which covers every way someone
   actually gets this value out of Drive.

2. **Validate what is left** — a Drive id is `[A-Za-z0-9_-]{10,}`. Reject anything else at
   `PUT /api/config` with "That does not look like a folder id — paste the part of the Drive URL
   after `/folders/`." Failing at save time names the field; failing at index time does not.

3. **Escape the id into the query** — `q` is built by string interpolation. A real Drive id cannot
   contain `'`, but this field holds whatever was pasted, and a value containing a quote produces a
   malformed query rather than a clean error. Escape it (`\\'`) or reject it under (2). Hardening,
   not an exploitable path: the value is operator-supplied and the scope is read-only.

## Related

Same underlying shape as [001](001-drive-api-not-enabled.md): the app has the information needed to
tell the user what to do and instead forwards Google's wire format. Both are fixed by the same
habit — translate at the boundary, log the payload, show a sentence.

## Reproducing

1. Setup page → Drive folder id → paste a full `https://drive.google.com/drive/folders/...` URL.
2. Save. It is accepted.
3. Re-index now → the 404 above.
