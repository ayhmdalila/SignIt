import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDeployment } from './deployment-check.mjs';

test('deployment checks avoid minting tokens or starting recognition', async () => {
  const calls = [];
  const results = await checkDeployment('https://site.test', async (url, options) => {
    calls.push([url.pathname, options]);
    if (url.pathname === '/') return new Response('page', { headers: { 'Content-Type': 'text/html',
      'Content-Security-Policy': "default-src 'self'", 'Permissions-Policy': 'camera=(self)', 'X-Content-Type-Options': 'nosniff' } });
    if (url.pathname === '/zoom-self-media.js') return new Response('export {}', { headers: { 'Content-Type': 'text/javascript' } });
    return new Response(null, { status: url.pathname === '/api/session' ? 405 : 400 });
  });
  assert.ok(results.every(result => result.ok));
  assert.equal(calls.find(([path]) => path === '/api/session')[1].method, undefined);
  assert.deepEqual(JSON.parse(calls.find(([path]) => path === '/api/zoom-signature')[1].body), { meetingNumber: 'invalid' });
});
test('deployment checks flag old assets and unconfigured signing', async () => {
  const results = await checkDeployment('https://site.test', async () => new Response(null, { status: 503 }));
  assert.ok(results.some(result => !result.ok && result.check === 'Current web assets'));
  assert.ok(results.some(result => !result.ok && result.status === 503 && result.check.includes('Zoom')));
  await assert.rejects(checkDeployment('https://user:password@site.test'), /without credentials/);
});
