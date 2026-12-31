// Explicit opt-in only. Sends the bundled, licensed two-second sample once.
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { handle } from './worker.mjs';

if (!process.argv.includes('--live')) throw new Error('Use --live to authorize one paid IRIS clip request.');
const config = parseEnv(await readFile(new URL('../backend/.env', import.meta.url), 'utf8'));
if (!config.SIGN_SPEAK_API_KEY) throw new Error('Local Sign-Speak credentials are missing.');
const clip = await readFile(new URL('../mobile/assets/hello.mp4', import.meta.url));
const limit = { limit: async () => ({ success: true }) };
let submissions = 0, polls = 0;
const upstream = async (url, options) => {
  if (options.method === 'POST') submissions++; else polls++;
  return fetch(url, options);
};
const response = await handle(new Request('https://localhost/api/clip', { method: 'POST',
  headers: { 'Content-Type': 'video/mp4' }, body: clip }),
{ LIVE_ENABLED: 'true', SIGN_SPEAK_API_KEY: config.SIGN_SPEAK_API_KEY, DEMO_LIMIT: limit, SITE_LIMIT: limit }, upstream);
const data = await response.json();
console.log(JSON.stringify({ status: response.status, submissions, polls,
  translated: typeof data.text === 'string' && data.text.trim().length > 0,
  reportedSeconds: typeof data.seconds === 'number' ? data.seconds : null,
  ...(response.ok ? {} : { error: data.error }) }));
if (!response.ok || !data.text || submissions !== 1) process.exitCode = 1;
