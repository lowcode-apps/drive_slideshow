# 001 — Re-index dumps a raw Drive 403 instead of saying what to do

**Reported** 26 Dec 2026 · **Status** Open · **Severity** Low (blocks first run; no data at risk)

## What happened

**Re-index now** on the setup page failed, and the note under the button filled
with a wall of JSON:

```
Failed: files.list failed: 403 { "error": { "code": 403, "message": "Google Drive
API has not been used in project 669403183249 before or it is disabled. Enable it
by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/
overview?project=669403183249 then retry. ..." , "status": "PERMISSION_DENIED",
"details": [ ... "reason": "SERVICE_DISABLED" ... ] } }
```

(Full payload at the bottom.)

## What it actually is

Two separate things, and only the first one stops the app working.

### 1. Setup step, not a code defect

The Drive API is not enabled on Google Cloud project **669403183249**. OAuth
succeeded — Google issued a token quite happily — but the project is not
authorised to call `drive.googleapis.com`, so the very first `files.list`
returns 403 `SERVICE_DISABLED`.

This is Part 2, step 2 of `docs/DEPLOY.md` ("Enable the Drive API"). Sign-in
working is what makes it easy to skip: the two are separate switches in the
console and only one of them was thrown.

**Fix:** open
<https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249>,
press **Enable**, wait a minute or two for it to propagate, then press
**Re-index now** again. Nothing in the app needs changing or redeploying.

### 2. The real defect: the app hands the user the upstream payload

`src/drive.ts:58`

```ts
if (!res.ok) throw new Error(`files.list failed: ${res.status} ${await res.text()}`)
```

That message travels unchanged through `src/app.ts:117` → `authAwareError` → a
500 body → `public/setup.js:85`, which renders it as `'Failed: ' + e.message`.

So Google's own diagnosis — which is unusually good, it names the project and
links the exact page to click — arrives as an unreadable block, on a TV-facing
setup page, in a project whose stated audience is someone who is not a DevOps
engineer. The information needed to fix it is present and unreadable.

Worth noting what is *not* wrong: `driveFetch` returns 403 immediately instead of
retrying (`src/drive.ts:29`), which is correct — a disabled API will not become
enabled on a 500 ms backoff. And the route answers 500 rather than 401, which is
also right: this is not an auth failure and must not raise the "Sign in again"
banner.

## Suggested fix

Parse the Drive error body once, in `drive.ts`, and map the handful of reasons
that have a specific human action onto a sentence plus a link:

| Reason | Message to show |
| --- | --- |
| `accessNotConfigured` / `SERVICE_DISABLED` | "The Drive API is not enabled on this Google Cloud project. Enable it here, wait a minute, then re-index." + the `activationUrl` from the payload |
| `insufficientPermissions` | "This account cannot read that folder." |
| `rateLimitExceeded` / `userRateLimitExceeded` | "Google is rate-limiting; try again in a minute." |
| anything else | "Drive refused the request (403)." + the first `error.message` line only |

Keep the full body for the log (`wrangler tail` / `~/.drive-slideshow/log`), not
for the page. The same treatment applies to the photo proxy, where a 403 on a
thumbnail currently surfaces as a bare `502 upstream 403`.

Roughly 30 lines in `drive.ts` plus a `details` field on the error JSON so
`setup.js` can render a link rather than text.

## Reproducing

1. New Google Cloud project, OAuth consent screen and client set up, Drive API
   left disabled.
2. Sign in on the setup page — it reports *signed in*, correctly.
3. Set a folder id, Save, **Re-index now**.
4. The JSON above appears.

## Full payload

```json
{
  "error": {
    "code": 403,
    "message": "Google Drive API has not been used in project 669403183249 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249 then retry. If you enabled this API recently, wait a few minutes for the action to propagate to our systems and retry.",
    "errors": [
      {
        "message": "Google Drive API has not been used in project 669403183249 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249 then retry. If you enabled this API recently, wait a few minutes for the action to propagate to our systems and retry.",
        "domain": "usageLimits",
        "reason": "accessNotConfigured",
        "extendedHelp": "https://console.developers.google.com"
      }
    ],
    "status": "PERMISSION_DENIED",
    "details": [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        "reason": "SERVICE_DISABLED",
        "domain": "googleapis.com",
        "metadata": {
          "activationUrl": "https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249",
          "consumer": "projects/669403183249",
          "service": "drive.googleapis.com",
          "serviceTitle": "Google Drive API",
          "containerInfo": "669403183249"
        }
      },
      {
        "@type": "type.googleapis.com/google.rpc.LocalizedMessage",
        "locale": "en-US",
        "message": "Google Drive API has not been used in project 669403183249 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249 then retry. If you enabled this API recently, wait a few minutes for the action to propagate to our systems and retry."
      },
      {
        "@type": "type.googleapis.com/google.rpc.Help",
        "links": [
          {
            "description": "Google developers console API activation",
            "url": "https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=669403183249"
          }
        ]
      }
    ]
  }
}
```

The project number is not a credential; no token, client secret or `TOKEN_KEY`
appears in this payload or in this file.
