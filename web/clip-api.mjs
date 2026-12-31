const MAX_BYTES = 8 * 1024 * 1024;
const pending = new Set(['queued', 'pending', 'processing', 'running', 'in_progress']);
const reply = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readClip(request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// The caller checks origin, provider configuration and rate limits before invoking this.
export async function handleClip(request, env, upstream, delay = wait) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'video/mp4')
    return reply(415, { error: 'An MP4 clip is required.' });
  try {
    const bytes = await readClip(request);
    if (!bytes) return reply(413, { error: 'Clip exceeds the 8 MB limit.' });
    if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(4, 8)) !== 'ftyp')
      return reply(400, { error: 'Invalid MP4 clip.' });
    const headers = { Authorization: `Bearer ${env.SIGN_SPEAK_API_KEY}`, 'Content-Type': 'application/json' };
    let response = await upstream('https://api.sign-speak.com/v1/sign/translations', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers,
      body: JSON.stringify({ model: 'iris.5.glance', input: { data: base64(bytes), mime_type: 'video/mp4' } }),
    });
    if (!response.ok) return reply(502, { error: `Sign-Speak rejected the clip (${response.status}).` });
    let result = await response.json();
    const deadline = Date.now() + 45000;
    for (let attempt = 0; pending.has(result.status); attempt++) {
      if (attempt >= 25 || Date.now() >= deadline || request.signal.aborted ||
          typeof result.id !== 'string' || !/^slrtx_[a-zA-Z0-9_-]+$/.test(result.id))
        return reply(504, { error: 'Clip translation did not finish in time.' });
      await delay(1000);
      if (request.signal.aborted) return reply(504, { error: 'Clip request was canceled.' });
      response = await upstream(`https://api.sign-speak.com/v1/sign/translations/${result.id}`, {
        redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: headers.Authorization },
      });
      if (!response.ok) return reply(502, { error: `Sign-Speak status failed (${response.status}).` });
      result = await response.json();
    }
    if (result.status !== 'completed' || typeof result.text !== 'string' || !result.text.trim())
      return reply(502, { error: 'Sign-Speak did not return a translation.' });
    const seconds = result.usage?.input_seconds;
    return reply(200, { text: result.text.slice(0, 2000),
      seconds: typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : null });
  } catch { return reply(502, { error: 'Clip translation failed or timed out.' }); }
}
