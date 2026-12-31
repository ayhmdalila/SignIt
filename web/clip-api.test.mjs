import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './worker.mjs';
import { handleClip } from './clip-api.mjs';

const limit = { limit: async () => ({ success: true }) };
const env = { LIVE_ENABLED: 'true', SIGN_SPEAK_API_KEY: 'test-only', DEMO_LIMIT: limit, SITE_LIMIT: limit };
const mp4 = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 109, 112, 52, 50, 0, 0, 0, 0]);
const request = (body = mp4, type = 'video/mp4', origin) => new Request('https://example.test/api/clip', {
  method: 'POST', headers: { 'Content-Type': type, ...(origin ? { Origin: origin } : {}) }, body,
});

test('clip endpoint requires configured provider, origin and rate limits', async () => {
  let calls = 0;
  const upstream = async () => { calls++; return Response.json({ status: 'completed', text: 'Hello' }); };
  assert.equal((await handle(request(), {}, upstream)).status, 503);
  assert.equal((await handle(request(mp4, 'video/mp4', 'https://other.test'), env, upstream)).status, 403);
  assert.equal((await handle(request(), { ...env, SITE_LIMIT: { limit: async () => ({ success: false }) } }, upstream)).status, 429);
  assert.equal((await handle(request(mp4, 'video/webm'), env, upstream)).status, 415);
  assert.equal((await handle(request(new Uint8Array(16)), env, upstream)).status, 400);
  assert.equal(calls, 0);
});

test('submits one IRIS 5 clip and returns only the translation and usage', async () => {
  let calls = 0;
  const response = await handleClip(request(), env, async (url, options) => {
    calls++;
    if (calls === 1) {
      assert.equal(url, 'https://api.sign-speak.com/v1/sign/translations');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'iris.5.glance');
      assert.equal(body.input.mime_type, 'video/mp4');
      assert.deepEqual(new Uint8Array(Buffer.from(body.input.data, 'base64')), mp4);
      return Response.json({ status: 'queued', id: 'slrtx_test' });
    }
    assert.equal(url, 'https://api.sign-speak.com/v1/sign/translations/slrtx_test');
    return Response.json({ status: 'completed', text: 'Hello', usage: { input_seconds: 2 }, secret: 'hidden' });
  }, async () => {});
  assert.deepEqual(await response.json(), { text: 'Hello', seconds: 2 });
  assert.equal(calls, 2);
});

test('rejects invalid job locations and oversized clips', async () => {
  const invalid = await handleClip(request(), env, async () => Response.json({ status: 'queued', id: '../other' }), async () => {});
  assert.equal(invalid.status, 504);
  let calls = 0;
  const large = await handleClip(request(new Uint8Array(8 * 1024 * 1024 + 1)), env, async () => { calls++; });
  assert.equal(large.status, 413);
  assert.equal(calls, 0);
});
