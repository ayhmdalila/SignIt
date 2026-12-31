import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './worker.mjs';

const limit = { limit: async () => ({ success: true }) };
const env = { LIVE_ENABLED: 'true', SIGN_SPEAK_API_KEY: 'test-only', DEMO_LIMIT: limit, SITE_LIMIT: limit };
const req = (path, headers = {}, body) => new Request(`https://demo.example${path}`, {
  method: 'POST', headers, body,
});

test('live endpoints fail closed and only return scoped provider data', async () => {
  assert.equal((await handle(req('/api/session'), {})).status, 503);
  assert.equal((await handle(new Request('https://demo.example/api/session'), env)).status, 405);
  assert.equal((await handle(req('/api/session'), { ...env, DEMO_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  const response = await handle(req('/api/session'), env, async (url, options) => {
    assert.match(url, /\/realtime\/client_secrets$/);
    const { session } = JSON.parse(options.body);
    assert.equal(session.slr.fps, 15);
    return Response.json({ client_secret: { value: 'ephemeral' }, session, private: 'never expose' });
  });
  assert.deepEqual(await response.json(), { clientSecret: 'ephemeral', iceServers: [] });
  assert.equal((await handle(req('/api/answer', { 'X-Session-Token': 'ephemeral' }, 'invalid'), env)).status, 400);
  const answer = await handle(req('/api/answer', { 'X-Session-Token': 'ephemeral' }, 'v=0\r\n'), env,
    async (url, options) => { assert.match(url, /\/realtime\/calls$/); assert.equal(options.headers.Authorization, 'Bearer ephemeral');
      return new Response('v=0\r\n', { headers: { Location: '/v1/realtime/calls/call_test' } }); });
  assert.equal(await answer.text(), 'v=0\r\n');
  assert.equal(answer.headers.get('X-Call-Id'), 'call_test');
});

test('only forwards bounded ICE fragments to the fixed Sign-Speak endpoint', async () => {
  const headers = { 'X-Session-Token': 'ephemeral', 'X-Call-Id': 'call_test' };
  const configured = { ...env, ICE_LIMIT: limit };
  assert.equal((await handle(req('/api/candidates', { ...headers, 'X-Call-Id': '../bad' }, 'a=test'), configured)).status, 400);
  const response = await handle(req('/api/candidates', headers, 'm=video 9 RTP 0\r\n'), configured, async (url, options) => {
    assert.equal(url, 'https://api.sign-speak.com/v1/realtime/calls/call_test');
    assert.equal(options.method, 'PATCH');
    return new Response(null, { status: 204 });
  });
  assert.equal(response.status, 204);
  const bad = await handle(req('/api/answer', headers, 'v=0\r\n'), env, async () =>
    new Response('v=0\r\n', { headers: { Location: 'https://evil.example/call_test' } }));
  assert.equal(bad.status, 502);
});
