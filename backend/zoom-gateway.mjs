import { meetingToken } from './provider.mjs';

// The web Worker authenticates as a service. Provider credentials stay in Vault.
async function matchesToken(actual, expectedHash) {
  if (!/^[a-f0-9]{64}$/.test(actual || '') || !/^[a-f0-9]{64}$/.test(expectedHash || '')) return false;
  const enc = new TextEncoder();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(actual)));
  const x = digest, y = Uint8Array.from(expectedHash.match(/../g), byte => parseInt(byte, 16));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
export async function handleZoomGateway(req, token, loadProvider, reply) {
  if (req.method !== 'POST' || req.headers.has('origin') ||
      !await matchesToken(req.headers.get('x-signit-gateway'), token)) return reply(403, { error: 'Forbidden' });
  const reader = req.body?.getReader();
  if (!reader) return reply(400, { error: 'Invalid meeting ID' });
  let size = 0, id = '';
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 11) { await reader.cancel(); return reply(400, { error: 'Invalid meeting ID' }); }
      id += decoder.decode(value, { stream: true });
    }
    id += decoder.decode();
  } catch { return reply(400, { error: 'Invalid meeting ID' }); }
  finally { reader.releaseLock(); }
  if (!/^\d{9,11}$/.test(id)) return reply(400, { error: 'Invalid meeting ID' });
  try {
    const env = await loadProvider();
    if (!env.ZOOM_CLIENT_ID || !env.ZOOM_CLIENT_SECRET) return reply(503, { error: 'Zoom unavailable' });
    return reply(200, { signature: meetingToken(env, id) });
  } catch { return reply(503, { error: 'Zoom unavailable' }); }
}
