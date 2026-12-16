// Edge function: onedrive-token-exchange
//
// The web app's OneDrive sign-in (src/lib/one-drive-web-auth.ts). Microsoft gives
// a sign-in through a "Single-page application" redirect URI a refresh token that
// dies after 24 hours, whatever the app does. A "Web" redirect URI, redeemed with
// the app's client secret, gets a normal refresh token instead: it lasts 90 days
// and renews itself each time it is used. The secret can't ship in a web page, so
// the code and refresh grants go through here.
//
// The MICROSOFT_CLIENT_SECRET never ships in the app: it lives in Supabase
// secrets. Set it once with:
//   supabase secrets set MICROSOFT_CLIENT_SECRET=<secret value>
// Optional:
//   MICROSOFT_CLIENT_ID (defaults to the Open Keep app registration's client ID)
//
// Contract:
//   POST { code: string, redirectUri: string, codeVerifier: string } -> exchange auth code (PKCE)
//   POST { refreshToken: string }                                    -> refresh grant
//   200 { access_token, expires_in, scope, token_type, refresh_token? }
//   200 { error, error_description? }   (Microsoft rejection surfaced at HTTP 200
//                                        so the client can branch on the body:
//                                        invalid_grant means sign in again)
//
// redirectUri must be the one the authorize request used, and must be registered
// under the app registration's "Web" platform (not "Single-page application"):
// https://app.openkeep.net/onedrive-auth, or http://localhost:PORT/onedrive-auth in dev.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  // baggage/traceparent/sentry-trace are Sentry distributed-tracing headers;
  // rejecting them in the preflight blocks the request entirely.
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, baggage, traceparent, sentry-trace',
};

const DEFAULT_MICROSOFT_CLIENT_ID = '9e205f3f-77ad-418d-8819-fc62fbbff7d6';
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
// Must match the scopes the web app asks for (ONEDRIVE_WEB_SCOPES in one-drive-web-auth.ts).
const SCOPES = 'User.Read Files.ReadWrite.AppFolder offline_access';

// Fields we forward to the client. Everything else (e.g. client_secret) never leaves this function.
const FORWARD_FIELDS = [
  'access_token',
  'expires_in',
  'refresh_token',
  'scope',
  'token_type',
] as const;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    if (req.method !== 'POST') {
      return json({ error: 'method_not_allowed' }, 405);
    }

    const clientId = Deno.env.get('MICROSOFT_CLIENT_ID') ?? DEFAULT_MICROSOFT_CLIENT_ID;
    const clientSecret = Deno.env.get('MICROSOFT_CLIENT_SECRET');
    if (!clientSecret) {
      console.error('[onedrive-token-exchange] MICROSOFT_CLIENT_SECRET is not configured in Supabase secrets');
      return json({ error: 'server_misconfigured', error_description: 'MICROSOFT_CLIENT_SECRET not set' }, 500);
    }

    let body: { code?: unknown; refreshToken?: unknown; redirectUri?: unknown; codeVerifier?: unknown };
    try {
      body = await req.json();
    } catch (_e) {
      return json({ error: 'invalid_request', error_description: 'Body must be JSON' }, 400);
    }

    const code = typeof body.code === 'string' ? body.code : undefined;
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : undefined;
    const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
    const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier : '';

    if (!!code === !!refreshToken) {
      return json({ error: 'invalid_request', error_description: 'Provide exactly one of "code" or "refreshToken"' }, 400);
    }
    if (code && (!redirectUri || !codeVerifier)) {
      return json({ error: 'invalid_request', error_description: '"code" needs "redirectUri" and "codeVerifier"' }, 400);
    }

    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      scope: SCOPES,
    });
    if (code) {
      form.set('grant_type', 'authorization_code');
      form.set('code', code);
      form.set('redirect_uri', redirectUri);
      form.set('code_verifier', codeVerifier);
      console.log(`[onedrive-token-exchange] Exchanging auth code for tokens (redirect_uri: ${redirectUri})`);
    } else {
      form.set('grant_type', 'refresh_token');
      form.set('refresh_token', refreshToken!);
      console.log('[onedrive-token-exchange] Refreshing access token');
    }

    const microsoftRes = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    const payload = await microsoftRes.json().catch(() => ({}) as Record<string, unknown>);

    if (!microsoftRes.ok) {
      const error = typeof payload.error === 'string' ? payload.error : `microsoft_http_${microsoftRes.status}`;
      const errorDescription = typeof payload.error_description === 'string' ? payload.error_description : undefined;
      // The first line of Microsoft's description carries the AADSTS code, which is what explains a rejection.
      console.error(`[onedrive-token-exchange] Microsoft rejected request: ${error} ${errorDescription?.split('\n')[0] ?? ''}`);
      return json({ error, error_description: errorDescription }, 200);
    }

    const result: Record<string, unknown> = {};
    for (const field of FORWARD_FIELDS) {
      if (payload[field] !== undefined) result[field] = payload[field];
    }
    console.log(
      `[onedrive-token-exchange] Success (hasRefreshToken=${Boolean(result.refresh_token)}, expiresIn=${result.expires_in})`,
    );

    return json(result, 200);
  } catch (e) {
    console.error('[onedrive-token-exchange] Unexpected failure', e);
    return json({ error: 'internal_error' }, 500);
  }
});
