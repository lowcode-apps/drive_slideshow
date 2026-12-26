import type { Store } from './store'
import type { Credentials, TokenSet } from './types'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

export type AuthFailure = 'no_token' | 'expired'

export class AuthError extends Error {
  constructor(readonly code: AuthFailure) {
    super(code)
  }
}

/**
 * access_type=offline and prompt=consent both matter. Without them Google
 * returns no refresh token on a repeat authorisation, and the app plays for an
 * hour and then dies with no way back except revoking access by hand.
 */
export function authUrl(creds: Credentials, redirectUri: string): string {
  const u = new URL(AUTH_URL)
  u.searchParams.set('client_id', creds.clientId)
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', SCOPE)
  u.searchParams.set('access_type', 'offline')
  u.searchParams.set('prompt', 'consent')
  u.searchParams.set('include_granted_scopes', 'true')
  return u.toString()
}

export async function exchangeCode(
  creds: Credentials,
  code: string,
  redirectUri: string,
): Promise<TokenSet> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  const body = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error?: string
    error_description?: string
  }
  if (!res.ok || !body.access_token) {
    throw new Error(`token exchange failed: ${body.error ?? res.status} ${body.error_description ?? ''}`)
  }
  if (!body.refresh_token) {
    throw new Error(
      'Google returned no refresh token. Revoke the app at myaccount.google.com/permissions and sign in again.',
    )
  }
  return {
    access: body.access_token,
    refresh: body.refresh_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  }
}

/**
 * The only way the rest of the app gets a bearer token. Refreshes a minute
 * before expiry; throws AuthError('expired') once the refresh token itself is
 * gone, which is what raises the "Sign in again" banner.
 */
export async function accessToken(store: Store, creds: Credentials): Promise<string> {
  const current = await store.getToken()
  if (!current) throw new AuthError('no_token')
  if (Date.now() < current.expiresAt - 60_000) return current.access

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: current.refresh,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      grant_type: 'refresh_token',
    }),
  })
  const body = (await res.json()) as {
    access_token?: string
    expires_in?: number
    error?: string
  }

  if (!res.ok || !body.access_token) {
    // invalid_grant is the 7-day Testing expiry, a password change, or a
    // manual revoke. All three need the same thing: sign in again.
    if (body.error === 'invalid_grant') {
      await store.clearToken()
      throw new AuthError('expired')
    }
    throw new Error(`token refresh failed: ${body.error ?? res.status}`)
  }

  const next: TokenSet = {
    // A refresh response carries no refresh_token; the old one stays valid.
    access: body.access_token,
    refresh: current.refresh,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  }
  await store.putToken(next)
  return next.access
}
