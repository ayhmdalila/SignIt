import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleZoomGateway } from './zoom-gateway.mjs';
import { handleZoomAuth } from '../web/zoom-auth.mjs';

const token = 'a'.repeat(64);
const tokenHash = createHash('sha256').update(token).digest('hex');
const reply = (status, data) => Response.json(data, { status });
const provider = async () => ({ ZOOM_CLIENT_ID: 'test-id', ZOOM_CLIENT_SECRET: 'test-secret' });
const gatewayRequest = (body, key = token, origin) => new Request('https://example.test/zoom-web', {
  method: 'POST', headers: { 'X-SignIt-Gateway': key, ...(origin ? { Origin: origin } : {}) }, body,
});
test('gateway authenticates before reading Vault and rejects invalid requests', async () => {
  let accessed = false;
  const load = async () => { accessed = true; return provider(); };
  assert.equal((await handleZoomGateway(gatewayRequest('123456789', 'b'.repeat(64)), tokenHash, load, reply)).status, 403);
  assert.equal((await handleZoomGateway(gatewayRequest('123456789', token, 'https://other.test'), tokenHash, load, reply)).status, 403);
  assert.equal((await handleZoomGateway(gatewayRequest('123456789012'), tokenHash, load, reply)).status, 400);
  assert.equal(accessed, false);
});
test('web Worker obtains participant signature from the authenticated Vault gateway', async () => {
  const limit = { limit: async () => ({ success: true }) };
  const env = { ZOOM_ENABLED: 'true', DEMO_LIMIT: limit, SITE_LIMIT: limit,
    SUPABASE_ZOOM_GATEWAY_URL: 'https://' + 'a'.repeat(20) + '.supabase.co/functions/v1/signit-web/zoom-web',
    SUPABASE_ZOOM_GATEWAY_TOKEN: token };
  const request = () => new Request('https://web.test/api/zoom-signature', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meetingNumber: '123456789' }) });
  const response = await handleZoomAuth(request(), env, async (url, options) => {
    assert.equal(url, env.SUPABASE_ZOOM_GATEWAY_URL);
    return handleZoomGateway(new Request(url, options), tokenHash, provider, reply);
  });
  assert.equal(response.status, 200);
  assert.match((await response.json()).signature, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal((await handleZoomAuth(request(), { ...env, SUPABASE_ZOOM_GATEWAY_URL: 'https://evil.test/' })).status, 503);
});
test('Worker rejects gateway responses for another meeting, host roles and expired tokens', async () => {
  const limit = { limit: async () => ({ success: true }) };
  const env = { ZOOM_ENABLED: 'true', DEMO_LIMIT: limit, SITE_LIMIT: limit,
    SUPABASE_ZOOM_GATEWAY_URL: 'https://' + 'a'.repeat(20) + '.supabase.co/functions/v1/signit-web/zoom-web',
    SUPABASE_ZOOM_GATEWAY_TOKEN: token };
  const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [{ mn: '987654321', role: 0, exp: now + 60 },
    { mn: '123456789', role: 1, exp: now + 60 }, { mn: '123456789', role: 0, exp: now - 1 }]) {
    const request = new Request('https://web.test/api/zoom-signature', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meetingNumber: '123456789' }) });
    const signature = enc({ alg: 'HS256' }) + '.' + enc(claims) + '.c2ln';
    const response = await handleZoomAuth(request, env, async () => Response.json({ signature }));
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /c2ln/);
  }
});
