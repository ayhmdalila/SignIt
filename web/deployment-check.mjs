import { pathToFileURL } from 'node:url';

export async function checkDeployment(base, request = fetch) {
  const url = new URL(base);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      url.username || url.password || url.search || url.hash) throw new Error('Use an HTTPS site URL without credentials or query parameters.');
  const get = path => request(new URL(path, url), { redirect: 'error', signal: AbortSignal.timeout(15000) });
  const results = [];
  const page = await get('/');
  results.push({ check: 'Home page', ok: page.ok && /text\/html/i.test(page.headers.get('content-type') || ''), status: page.status });
  results.push({ check: 'Security headers', ok: ['content-security-policy', 'permissions-policy',
    'x-content-type-options'].every(name => page.headers.has(name)) });
  const asset = await get('/zoom-self-media.js');
  results.push({ check: 'Current web assets', ok: asset.ok && /(?:java|ecma)script/i.test(asset.headers.get('content-type') || ''), status: asset.status });
  // An invalid ID exercises configuration and validation without minting a token.
  const auth = await request(new URL('/api/zoom-signature', url), { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meetingNumber: 'invalid' }),
    signal: AbortSignal.timeout(15000) });
  results.push({ check: 'Zoom signing configured and rejects invalid IDs', ok: auth.status === 400, status: auth.status });
  const iris = await get('/api/session');
  results.push({ check: 'IRIS route rejects GET without starting a session', ok: iris.status === 405, status: iris.status });
  return results;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.error('Usage: node deployment-check.mjs https://site.example'); process.exitCode = 2; }
  else try {
    const results = await checkDeployment(process.argv[2]);
    for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.check}${result.status ? ` (${result.status})` : ''}`);
    if (results.some(result => !result.ok)) process.exitCode = 1;
  } catch (error) { console.error('Deployment check failed:', error.message); process.exitCode = 1; }
}
