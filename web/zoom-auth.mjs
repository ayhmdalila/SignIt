const json = (status, data) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

const MAX_BODY_BYTES = 1024;
const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The gateway is trusted over HTTPS. Check its response for the requested
// participant scope before returning it to the browser.
function participantResponse(signature, meetingNumber) {
  if (typeof signature !== 'string' || signature.length > 4096 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(signature)) return false;
  try {
    const [header, payload] = signature.split('.');
    const decode = part => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    const h = decode(header), p = decode(payload), now = Math.floor(Date.now() / 1000);
    return h.alg === 'HS256' && p.role === 0 && p.mn === meetingNumber &&
      Number.isSafeInteger(p.exp) && p.exp > now && p.exp <= now + 7200;
  } catch { return false; }
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function signParticipant(clientId, clientSecret, meetingNumber) {
  const iat = Math.floor(Date.now() / 1000) - 30;
  const exp = iat + 3600;
  const header = base64url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = base64url(encoder.encode(JSON.stringify({
    appKey: clientId, mn: meetingNumber, role: 0, iat, exp, tokenExp: exp,
  })));
  const message = `${header}.${payload}`;
  const key = await crypto.subtle.importKey('raw', encoder.encode(clientSecret), {
    name: 'HMAC', hash: 'SHA-256',
  }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return `${message}.${base64url(new Uint8Array(signature))}`;
}

// Public participant-only signing endpoint for the browser Meeting SDK.
export async function handleZoomAuth(request, env, upstream = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'POST required.' });
  const clientId = typeof env.ZOOM_CLIENT_ID === 'string' ? env.ZOOM_CLIENT_ID.trim() : '';
  const clientSecret = typeof env.ZOOM_CLIENT_SECRET === 'string' ? env.ZOOM_CLIENT_SECRET.trim() : '';
  const gateway = env.SUPABASE_ZOOM_GATEWAY_URL || '';
  const gatewayToken = env.SUPABASE_ZOOM_GATEWAY_TOKEN || '';
  const useGateway = !!(gateway || gatewayToken);
  const validGateway = /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/signit-web\/zoom-web$/.test(gateway) &&
    /^[a-f0-9]{64}$/.test(gatewayToken);
  if (env.ZOOM_ENABLED !== 'true' || (useGateway ? !validGateway : !clientId || !clientSecret))
    return json(503, { error: 'Zoom is not configured.' });
  if (!env.DEMO_LIMIT || !env.SITE_LIMIT) return json(503, { error: 'Demo limits are not configured.' });
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: 'Origin not allowed.' });
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
    return json(415, { error: 'JSON required.' });
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const [personal, site] = await Promise.all([
      env.DEMO_LIMIT.limit({ key: ip }), env.SITE_LIMIT.limit({ key: 'demo' }),
    ]);
    if (!personal.success || !site.success) return json(429, { error: 'Demo is busy. Try again in a minute.' });
  } catch { return json(503, { error: 'Demo limits are unavailable.' }); }
  let body;
  try {
    const raw = await readBody(request);
    if (raw === null) return json(413, { error: 'Request is too large.' });
    body = JSON.parse(raw);
  } catch { return json(400, { error: 'Invalid JSON.' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'meetingNumber') ||
      typeof body.meetingNumber !== 'string' || !/^\d{9,11}$/.test(body.meetingNumber))
    return json(400, { error: 'Invalid meeting number.' });
  try {
    if (useGateway) {
      const response = await upstream(gateway, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'text/plain', 'X-SignIt-Gateway': gatewayToken }, body: body.meetingNumber });
      if (!response.ok) return json(503, { error: 'Zoom signing is unavailable.' });
      const result = await response.json();
      if (!participantResponse(result.signature, body.meetingNumber))
        return json(503, { error: 'Zoom signing is unavailable.' });
      return json(200, { signature: result.signature });
    }
    return json(200, { signature: await signParticipant(clientId, clientSecret, body.meetingNumber) });
  } catch { return json(503, { error: 'Zoom signing is unavailable.' }); }
}
