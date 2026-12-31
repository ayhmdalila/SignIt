import { handleZoomAuth } from './zoom-auth.mjs';
import { handleClip } from './clip-api.mjs';

const json = (status, data) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

async function readLimited(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function handle(request, env, upstream = fetch) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) {
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    const ancestors = url.pathname === '/zoom-frame.html' ? "'self'" : "'none'";
    headers.set('Content-Security-Policy', `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://zoom.us https://*.zoom.us https://dmogdx0jrul3u.cloudfront.net; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' https://zoom.us https://*.zoom.us wss://*.zoom.us https://zoom.com https://*.zoom.com wss://*.zoom.com https://zoom.com.cn https://*.zoom.com.cn wss://*.zoom.com.cn https://huggingface.co https://*.huggingface.co https://*.hf.co; media-src 'self' blob: https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; frame-ancestors ${ancestors}; base-uri 'self'; form-action 'self'`);
    headers.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), autoplay=(self), geolocation=()');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  }
  if (url.pathname === '/api/zoom-signature') return handleZoomAuth(request, env, upstream);
  if (!['/api/session', '/api/answer', '/api/candidates', '/api/clip'].includes(url.pathname)) return json(404, { error: 'Unknown endpoint.' });
  if (request.method !== 'POST') return json(405, { error: 'POST required.' });
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json(403, { error: 'Origin not allowed.' });
  if (env.LIVE_ENABLED !== 'true' || !env.SIGN_SPEAK_API_KEY)
    return json(503, { error: 'Live recognition is not configured.' });
  if (url.pathname === '/api/candidates') {
    if (!env.ICE_LIMIT) return json(503, { error: 'ICE limits are not configured.' });
    const token = request.headers.get('X-Session-Token');
    const callId = request.headers.get('X-Call-Id');
    if (!token || token.length > 4096 || !/^call_[A-Za-z0-9_-]{1,128}$/.test(callId || ''))
      return json(400, { error: 'Invalid call.' });
    try {
      if (!(await env.ICE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' })).success)
        return json(429, { error: 'Network setup is busy. Try again.' });
      const body = await readLimited(request, 16384);
      if (!/^(m=|a=)/.test(body)) return json(400, { error: 'Invalid ICE fragment.' });
      const response = await upstream('https://api.sign-speak.com/v1/realtime/calls/' + callId, {
        method: 'PATCH', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/trickle-ice-sdpfrag' }, body,
      });
      return response.ok ? new Response(null, { status: 204 }) : json(502, { error: 'ICE update rejected.' });
    } catch { return json(502, { error: 'ICE update failed.' }); }
  }
  if (!env.DEMO_LIMIT || !env.SITE_LIMIT) return json(503, { error: 'Demo limits are not configured.' });
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const [personal, site] = await Promise.all([
    env.DEMO_LIMIT.limit({ key: ip }), env.SITE_LIMIT.limit({ key: 'demo' }),
  ]);
  if (!personal.success || !site.success) return json(429, { error: 'Demo is busy. Try again in a minute.' });
  try {
    if (url.pathname === '/api/clip') return await handleClip(request, env, upstream);
    if (url.pathname === '/api/session') {
      const response = await upstream('https://api.sign-speak.com/v1/realtime/client_secrets', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { Authorization: `Bearer ${env.SIGN_SPEAK_API_KEY}`, 'Content-Type': 'application/json', 'Sign-Speak-Beta': 'sign-activity-detection' },
        body: JSON.stringify({ session: { modalities: ['slr'], slr: {
          model: 'iris.5.glance', fps: 15, interim: { model: 'iris.5.glimpse', rate_hz: 3 },
          sign_activity_detection: { enabled: true, autotrigger: true },
        } } }),
      });
      if (!response.ok) return json(502, { error: `Sign-Speak rejected the session (${response.status}).` });
      const result = await response.json();
      if (typeof result.client_secret?.value !== 'string' || result.session?.slr?.sign_activity_detection?.autotrigger !== true)
        return json(502, { error: 'Automatic IRIS recognition is unavailable for this account.' });
      return json(200, { clientSecret: result.client_secret.value, iceServers: result.ice_servers || [] });
    }
    const token = request.headers.get('X-Session-Token');
    if (!token || token.length > 4096) return json(400, { error: 'Invalid session token.' });
    const sdp = await readLimited(request, 65536);
    if (!sdp.startsWith('v=0')) return json(400, { error: 'Invalid WebRTC offer.' });
    const response = await upstream('https://api.sign-speak.com/v1/realtime/calls', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/sdp' }, body: sdp,
    });
    if (!response.ok) return json(502, { error: `IRIS connection rejected (${response.status}).` });
    let call;
    try { call = new URL(response.headers.get('Location'), 'https://api.sign-speak.com'); } catch { /* Invalid location. */ }
    const callId = call?.origin === 'https://api.sign-speak.com' && call.pathname.match(/^\/v1\/realtime\/calls\/(call_[A-Za-z0-9_-]{1,128})$/)?.[1];
    if (!callId) return json(502, { error: 'IRIS did not return a valid call location.' });
    return new Response(await response.text(), { headers: {
      'Content-Type': 'application/sdp', 'Cache-Control': 'no-store', 'X-Call-Id': callId,
    } });
  } catch { return json(502, { error: 'IRIS connection failed or timed out.' }); }
}

export default { fetch: (request, env) => handle(request, env) };
