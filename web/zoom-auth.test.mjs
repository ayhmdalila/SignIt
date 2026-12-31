import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { handleZoomAuth } from './zoom-auth.mjs';

const limit = { limit: async () => ({ success: true }) };
const env = {
  ZOOM_ENABLED: 'true', ZOOM_CLIENT_ID: 'test-client-id', ZOOM_CLIENT_SECRET: 'test-secret',
  DEMO_LIMIT: limit, SITE_LIMIT: limit,
};
const request = (body, headers = {}) => new Request('https://demo.example/api/zoom-signature', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('signs only a participant token with the client ID and valid HMAC', async () => {
  const response = await handleZoomAuth(request({ meetingNumber: '12345678901' }, {
    Origin: 'https://demo.example',
  }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const { signature } = await response.json();
  const [header, payload, mac] = signature.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'HS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(claims.appKey, env.ZOOM_CLIENT_ID);
  assert.equal(claims.mn, '12345678901');
  assert.equal(claims.role, 0);
  assert.equal(claims.exp - claims.iat, 3600);
  assert.equal(claims.tokenExp, claims.exp);
  assert.ok(Math.abs(claims.iat - Math.floor(Date.now() / 1000)) < 60);
  assert.equal(mac, createHmac('sha256', env.ZOOM_CLIENT_SECRET).update(`${header}.${payload}`).digest('base64url'));
});

test('fails closed without configuration and respects existing limits', async () => {
  const body = { meetingNumber: '123456789' };
  for (const change of [{ ZOOM_ENABLED: 'false' }, { ZOOM_CLIENT_ID: '' },
    { ZOOM_CLIENT_SECRET: undefined }, { DEMO_LIMIT: undefined }, { SITE_LIMIT: undefined },
    { SITE_LIMIT: { limit: async () => { throw new Error('unavailable'); } } }]) {
    assert.equal((await handleZoomAuth(request(body), { ...env, ...change })).status, 503);
  }
  for (const name of ['DEMO_LIMIT', 'SITE_LIMIT']) {
    assert.equal((await handleZoomAuth(request(body), {
      ...env, [name]: { limit: async () => ({ success: false }) },
    })).status, 429);
  }
  assert.equal((await handleZoomAuth(new Request('https://demo.example/api/zoom-signature'), env)).status, 405);
});

test('rejects invalid numbers, requested roles, foreign origins, and oversized input', async () => {
  for (const body of [null, [], {}, { meetingNumber: 123456789 }, { meetingNumber: '12345678' },
    { meetingNumber: '123456789012' }, { meetingNumber: '123 456 789' },
    { meetingNumber: '123456789', role: 1 }, '{broken']) {
    assert.equal((await handleZoomAuth(request(body), env)).status, 400);
  }
  for (const number of ['123456789', '1234567890', '12345678901']) {
    assert.equal((await handleZoomAuth(request({ meetingNumber: number }), env)).status, 200);
  }
  assert.equal((await handleZoomAuth(request('x'.repeat(1025)), env)).status, 413);
  assert.equal((await handleZoomAuth(request({ meetingNumber: '123456789' }, {
    Origin: 'https://other.example',
  }), env)).status, 403);
  assert.equal((await handleZoomAuth(request('{}', { 'Content-Type': 'text/plain' }), env)).status, 415);
});
