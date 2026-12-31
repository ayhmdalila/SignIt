// Explicit, local-only acceptance test. Meeting details arrive on stdin.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { handle } from './worker.mjs';
import { parseMeeting } from './public/meeting-utils.js';

const irisOnly = process.argv.includes('--iris-only');
if (!irisOnly && !process.argv.includes('--join')) throw new Error('Explicit --join or --iris-only is required.');
let meeting;
if (!irisOnly) {
  const input = createInterface({ input: process.stdin, terminal: false });
  let line;
  for await (const value of input) { line = value; break; }
  input.close(); process.stdin.pause();
  if (!line || line.length > 8192) throw new Error('Meeting details required on stdin.');
  meeting = JSON.parse(line);
  if (!parseMeeting(meeting.join_url) || typeof meeting.password !== 'string')
    throw new Error('Invalid meeting details.');
}

const secrets = parseEnv(await readFile(new URL('../backend/.env', import.meta.url), 'utf8'));
if (!irisOnly && (!secrets.ZOOM_CLIENT_ID || !secrets.ZOOM_CLIENT_SECRET)) throw new Error('Local Zoom SDK credentials are missing.');
const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.json': 'application/json' };
const assets = { async fetch(request) {
  const path = new URL(request.url).pathname;
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(resolve(root) + sep)) return new Response('Forbidden', { status: 403 });
  try { return new Response(await readFile(file), { headers: { 'Content-Type': mime[extname(file)] || 'application/octet-stream' } }); }
  catch { return new Response('Not found', { status: 404 }); }
} };
const limit = { limit: async () => ({ success: true }) };
let live = false, sessionRequests = 0;
const server = createServer(async (req, res) => {
  try {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > 65536) { res.writeHead(413); res.end(); return; }
      chunks.push(chunk);
    }
    if (req.url === '/api/session' && ++sessionRequests > 1) { res.writeHead(429); res.end(); return; }
    const request = new Request('http://127.0.0.1:' + server.address().port + req.url, {
      method: req.method, headers: req.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await handle(request, { ASSETS: assets, ZOOM_ENABLED: 'true',
      ZOOM_CLIENT_ID: secrets.ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET: secrets.ZOOM_CLIENT_SECRET,
      LIVE_ENABLED: String(live), SIGN_SPEAK_API_KEY: live ? secrets.SIGN_SPEAK_API_KEY : '',
      DEMO_LIMIT: limit, SITE_LIMIT: limit, ICE_LIMIT: limit });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port + '/';
const env = { ...process.env, SIGNIT_TEST_URL: base, SIGNIT_TEST_CAMERA: '1', SIGNIT_TEST_ISOLATED: '1' };
for (const key of Object.keys(env)) if (/^(ZOOM_CLIENT_|SIGN_SPEAK_|CLOUDFLARE_)/i.test(key)) delete env[key];
for (const key of ['SIGNIT_TEST_IRIS', 'SIGNIT_TEST_ZOOM_INIT', 'SIGNIT_TEST_ZOOM_MEETING',
  'SIGNIT_TEST_ZOOM_PASSWORD', 'SIGNIT_TEST_ZOOM_ALLOW_JOIN', 'SIGNIT_TEST_ZOOM_SEND']) delete env[key];

async function run(extra) {
  return await new Promise(resolve => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./browser-smoke.mjs', import.meta.url))],
      { env: { ...env, ...extra }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', data => { output = (output + data).slice(-12000); });
    child.stderr.on('data', data => { errors = (errors + data).slice(-12000); });
    child.on('error', () => resolve(false));
    child.on('close', code => {
      for (const row of output.split(/\r?\n/)) {
        if (/^(Isolated browser context check passed\.|Real Zoom participant [AB] connected\.|Mock signing produced a reviewable phrase in the real meeting\.|Zoom confirmed the chat send\.|Confirmed chat reached the second real Zoom participant\.|Browser smoke passed:)/.test(row))
          console.log(row);
        else if (row.startsWith('Live IRIS sample: ')) console.log(row);
      }
      if (code !== 0) {
        const safe = errors.match(/Real Zoom (?:join failed \([a-z-]+, signature HTTP \d{1,3}(?:, SDK code \d{3,5})?(?:, property (?:createClient|on|init|join|destroyClient|default|subtle|userId))?\)|chat failed \([a-z0-9-]+\))\.|Admission probe: (?:null|\{"(?:meeting|error)":(?:true|false)(?:,"user":(?:true|false),"hold":(?:true|false|null))?\})/)?.[0];
        console.log(safe || 'Browser acceptance test failed or timed out. Detailed output suppressed to protect meeting credentials.');
      }
      resolve(code === 0);
    });
  });
}
try {
  const passed = irisOnly ? await run({}) : await run({ SIGNIT_TEST_ZOOM_MEETING: meeting.join_url,
    SIGNIT_TEST_ZOOM_PASSWORD: meeting.password, SIGNIT_TEST_ZOOM_ALLOW_JOIN: '1', SIGNIT_TEST_ZOOM_SEND: '1' });
  console.log('IRIS session requests during mock test: ' + sessionRequests);
  if (!passed || sessionRequests !== 0) process.exitCode = 1;
  else if (process.argv.includes('--live')) {
    if (!secrets.SIGN_SPEAK_API_KEY) throw new Error('Local IRIS credentials are missing.');
    live = true;
    const ok = await run({ SIGNIT_TEST_IRIS: '1' });
    console.log('Live IRIS session requests: ' + sessionRequests);
    if (!ok) process.exitCode = 1;
  }
} finally { await new Promise(resolve => server.close(resolve)); }
