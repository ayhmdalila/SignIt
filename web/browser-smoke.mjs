import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { handle } from './worker.mjs';
import { parseMeeting } from './public/meeting-utils.js';

const zoomMeeting = process.env.SIGNIT_TEST_ZOOM_MEETING;
if (zoomMeeting || process.env.SIGNIT_TEST_ZOOM_SEND === '1') {
  const testUrl = new URL(process.env.SIGNIT_TEST_URL || 'about:blank');
  const local = testUrl.protocol === 'http:' && testUrl.hostname === '127.0.0.1';
  if (!zoomMeeting || process.env.SIGNIT_TEST_ZOOM_ALLOW_JOIN !== '1' ||
      !(local || testUrl.protocol === 'https:') || !parseMeeting(zoomMeeting))
    throw new Error('Real Zoom testing requires a valid test meeting, a local or HTTPS test URL and explicit join approval.');
}

const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.mp4': 'video/mp4' };
let useTestZoom = false;
// This adapter is served only by the local smoke-test server.
const testZoomModule = `
export default {
  createClient() {
    const listeners = new Map();
    let pins = [];
    window.__testZoom = { views: [] };
    return {
      on: (name, fn) => listeners.set(name, fn),
      init: async options => {
        window.__testZoom.galleryLimit = options.maximumVideosInGalleryView;
        window.__testZoom.initialView = options.customize?.video?.defaultViewType;
        return '';
      },
      join: async () => { listeners.get('connection-change')?.({ state: 'Connected' }); return ''; },
      getCurrentMeetingInfo: () => ({ isInMeeting: true }),
      getAttendeeslist: () => [{ userId: 1, userName: 'Self' }, { userId: 2, userName: 'Test participant', video: true }],
      getCurrentUser: () => ({ userId: 1, isHold: false }),
      getPinList: () => [...pins],
      removeAllPins: async () => { pins = []; return ''; },
      addPin: async id => { pins.push(id); return ''; },
      setViewType: async view => { window.__testZoom.views.push(view); return ''; },
      sendChat: async message => ({ message }),
      leaveMeeting: async () => '',
    };
  },
  destroyClient() {},
};`;
const assets = { async fetch(request) {
  const path = new URL(request.url).pathname;
  if (useTestZoom && path === '/vendor/zoom/client.js')
    return new Response(testZoomModule, { headers: { 'Content-Type': 'text/javascript' } });
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(resolve(root) + sep)) return new Response('Forbidden', { status: 403 });
  try { return new Response(await readFile(file), { headers: { 'Content-Type': mime[extname(file)] || 'application/octet-stream' } }); }
  catch { return new Response('Not found', { status: 404 }); }
} };
const server = createServer(async (req, res) => {
  try {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const request = new Request('http://127.0.0.1:' + server.address().port + req.url, {
      method: req.method, headers: req.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await handle(request, { ASSETS: assets });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(500); res.end(); }
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function luminance(hex) {
  let value = hex.trim().replace(/^#/, '');
  if (/^[\da-f]{3}$/i.test(value)) value = [...value].map(c => c + c).join('');
  assert.match(value, /^[\da-f]{6}$/i);
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}
const deadline = (promise, ms = 10000) => Promise.race([promise, new Promise((_, reject) => {
  const timer = setTimeout(() => reject(new Error('Browser protocol timed out.')), ms); timer.unref();
})]);
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    try { const result = await fn(); if (result) return result; } catch { /* Retry startup. */ }
    if (Date.now() > end) throw new Error('Browser startup timed out.');
    await sleep(100);
  }
}
const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
const profile = await mkdtemp(join(tmpdir(), 'signit-smoke-'));
let browser, ws, browserErrors = '', zoomPhase = 'startup';
const extraSockets = [];
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chromeEnv = { ...process.env };
  delete chromeEnv.SIGNIT_TEST_ZOOM_PASSWORD;
  browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--window-size=1280,900',
    ...(zoomMeeting ? ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] : []),
    ...(process.env.SIGNIT_TEST_CAMERA === '1' ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : []),
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--remote-allow-origins=*',
    '--user-data-dir=' + profile, 'about:blank'],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: chromeEnv });
  browser.stderr.on('data', data => { browserErrors = (browserErrors + data).slice(-2000); });
  browser.on('error', () => {});
  const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(10000) })).json();
  ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await deadline(new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }));
  let sequence = 0; const calls = new Map(), exceptions = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    if (message.id) { const call = calls.get(message.id); calls.delete(message.id); message.error ? call.reject(message.error) : call.resolve(message.result); }
  };
  const cdp = (method, params = {}, timeout = 10000) => deadline(new Promise((resolve, reject) => {
    const id = ++sequence; calls.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
  }), timeout);
  const evaluate = async (expression, timeout = 10000) => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeout);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const accessible = async (role, name) => {
    const { nodes } = await cdp('Accessibility.getFullAXTree');
    return nodes.some(node => !node.ignored && node.role?.value === role && name.test(node.name?.value || ''));
  };
  const key = async (key, code, windowsVirtualKeyCode) => {
    await cdp('Input.dispatchKeyEvent', { type:'keyDown', key, code, windowsVirtualKeyCode });
    await cdp('Input.dispatchKeyEvent', { type:'keyUp', key, code, windowsVirtualKeyCode });
  };
  async function connectProtocol(url) {
      const socket = new WebSocket(url);
      extraSockets.push(socket);
      await deadline(new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; }));
      let seq = 0; const pending = new Map();
      socket.onmessage = ({ data }) => {
        const reply = JSON.parse(data), call = pending.get(reply.id);
        if (!call) return;
        pending.delete(reply.id);
        reply.error ? call.reject(reply.error) : call.resolve(reply.result);
      };
      const call = (method, params = {}) => deadline(new Promise((resolve, reject) => {
        const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
      }));
      return { call, close: () => socket.close() };
  }
  let browserProtocol;
  async function isolatedPage(url) {
    if (!browserProtocol) {
      const version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
      browserProtocol = await connectProtocol(version.webSocketDebuggerUrl);
    }
    const { browserContextId } = await browserProtocol.call('Target.createBrowserContext');
    let pageProtocol;
    try {
      const { targetId } = await browserProtocol.call('Target.createTarget', { url: 'about:blank', browserContextId });
      const target = await until(async () => {
        const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        return pages.find(page => page.id === targetId);
      });
      pageProtocol = await connectProtocol(target.webSocketDebuggerUrl);
      const { call } = pageProtocol;
      const evaluate = async expression => {
        const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error('Isolated page evaluation failed.');
        return result.result.value;
      };
      await call('Runtime.enable'); await call('Page.enable'); await call('Page.navigate', { url });
      await until(() => evaluate("document.documentElement?.dataset.theme === 'system'"));
      return { call, evaluate, close: async () => {
        pageProtocol.close(); await browserProtocol.call('Target.disposeBrowserContext', { browserContextId });
      } };
    } catch (error) {
      pageProtocol?.close(); await browserProtocol.call('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
      throw error;
    }
  }
  await cdp('Runtime.enable'); await cdp('Page.enable');
  const target = process.env.SIGNIT_TEST_URL || 'http://127.0.0.1:' + server.address().port;
  await cdp('Page.navigate', { url: target });
  await until(() => evaluate("document.documentElement.dataset.theme === 'system'"));
  if (process.env.SIGNIT_TEST_INLINE_SPEECH === '1') {
    await evaluate(`(async () => {
      window.__speechBlocked = [];
      addEventListener('securitypolicyviolation', event => {
        try { window.__speechBlocked.push(new URL(event.blockedURI).hostname + ':' + event.effectiveDirective); } catch {}
      });
      const { InlineSpeech } = await import('/inline-speech.js');
      const enable = InlineSpeech.prototype.enable;
      InlineSpeech.prototype.enable = function() { window.__testSpeech = this; return enable.call(this); };
    })()`);
    await cdp('Runtime.evaluate', { expression: `document.querySelector('#speaker').click(); document.querySelector('#speech-enable').click()`, userGesture: true });
    let voiceState;
    try {
      voiceState = await until(async () => {
        const state = await evaluate("document.querySelector('#speech-status').textContent");
        return state === 'Voice ready.' || state.includes('failed') ? state : false;
      }, 120000);
    } catch {
      const state = await evaluate("document.querySelector('#speech-status').textContent");
      const blocked = await evaluate('window.__speechBlocked');
      throw new Error('Inline voice timed out: ' + String(state).replace(/[^a-zA-Z0-9 .·%…-]/g, '').slice(0, 100) +
        ' blocked: ' + blocked.filter(x => /^[a-z0-9.:-]{1,140}$/.test(x)).slice(0, 5).join(','));
    }
    assert.equal(voiceState, 'Voice ready.');
    assert.equal(await evaluate("window.__testSpeech.speak('SignIt voice test.')", 60000), true);
    await until(() => evaluate('!window.__testSpeech.source'), 30000);
    await cdp('Runtime.evaluate', { expression: `document.querySelector('#speech-close').click()`, userGesture: true });
    console.log('Inline voice loaded and played without opening another tab.');
  }
  assert.equal(await evaluate("document.title"), 'SignIt');
  if (!process.env.SIGNIT_TEST_URL) {
    // Load the actual built SDK modules in separate documents without joining
    // a meeting or initializing media. The interaction tests below use adapters.
    const sdkExports = await evaluate(`(async () => {
      const results = [];
      for (const [path, methods] of [
        ['/vendor/zoom/client.js', ['createClient', 'destroyClient']],
        ['/vendor/zoom/mobile.js', ['init', 'join', 'inMeetingServiceListener']]
      ]) {
        const frame = document.createElement('iframe');
        frame.hidden = true;
        const loaded = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; });
        frame.src = '/zoom-frame.html'; document.body.append(frame);
        try {
          await loaded;
          const script = frame.contentDocument.createElement('script');
          script.type = 'module';
          script.textContent = 'import(' + JSON.stringify(path) + ').then(m => { window.__sdkSmoke = ' +
            JSON.stringify(methods) + '.every(n => typeof m.default?.[n] === "function"); }).catch(() => { window.__sdkSmoke = false; });';
          frame.contentDocument.body.append(script);
          const result = await new Promise(resolve => {
            const timer = setInterval(() => {
              if (typeof frame.contentWindow.__sdkSmoke === 'boolean') {
                clearInterval(timer); resolve(frame.contentWindow.__sdkSmoke);
              }
            }, 50);
            setTimeout(() => { clearInterval(timer); resolve(false); }, 20000);
          });
          results.push(result);
        } finally { frame.remove(); }
      }
      return results;
    })()`, 30000);
    assert.deepEqual(sdkExports, [true, true], 'Built Zoom SDK entrypoints must load.');
  }
  if (process.env.SIGNIT_TEST_ISOLATED === '1') {
    const page = await isolatedPage(target);
    try {
      await page.evaluate("localStorage.setItem('signit-test-isolation', 'isolated')");
      assert.equal(await evaluate("localStorage.getItem('signit-test-isolation')"), null);
    } finally { await page.close(); }
    console.log('Isolated browser context check passed.');
  }
  await cdp('Accessibility.enable');
  assert.equal(await accessible('textbox', /^Meeting link or ID$/), true, 'Meeting input needs an accessible label.');
  assert.equal(await accessible('button', /^Join meeting$/), true, 'Join button needs an accessible name.');
  for (const scheme of ['light', 'dark']) {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name:'prefers-color-scheme', value:scheme }] });
    const colors = await evaluate(`Object.fromEntries(['text','muted','bg','card','accent','accent-text','focus'].map(
      name => [name, getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim()]))`);
    for (const [front, back, minimum] of [
      ['text','bg',4.5], ['text','card',4.5], ['muted','bg',4.5], ['muted','card',4.5],
      ['accent-text','accent',4.5], ['focus','card',3],
    ]) assert.ok(contrast(colors[front], colors[back]) >= minimum, `${scheme} ${front} on ${back} needs more contrast.`);
  }
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await evaluate("document.querySelector('#join').focus()");
  await evaluate("document.querySelector('#meeting').value='https://zoom.us/j/1234567890'; document.querySelector('#name').value='Test signer'; document.querySelector('#join-form').requestSubmit()");
  assert.equal(await evaluate("document.querySelector('#join-preview').open && document.querySelector('#preview-join').disabled"), true);
  assert.match(await evaluate("document.querySelector('#preview-meeting').textContent"), /Test signer/);
  assert.equal(await accessible('dialog', /^Before you join$/), true, 'Preview dialog needs an accessible name.');
  assert.equal(await accessible('checkbox', /Zoom may share meeting audio and video/), true);
  await evaluate("document.querySelector('#preview-consent').focus()");
  await key(' ', 'Space', 32);
  assert.equal(await evaluate("!document.querySelector('#preview-join').disabled"), true, 'Consent must work with a keyboard.');
  await key('Escape', 'Escape', 27);
  await until(() => evaluate("!document.querySelector('#join-preview').open"));
  assert.equal(await evaluate("document.activeElement.id"), 'join', 'Closing the dialog must restore focus.');
  await evaluate("document.querySelector('#meeting').value=''; document.querySelector('#name').value=''");
  if (process.env.SIGNIT_INSPECT_SAMPLE === '1') {
    const sheet = await evaluate(`(async () => {
      const video = document.createElement('video'); video.muted = true; video.src = '/vendor/practice/alphabet.mp4';
      video.style.cssText = 'position:fixed;bottom:0;right:0;width:160px;height:120px';
      document.body.append(video);
      await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = reject; });
      const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
      const ctx = canvas.getContext('2d');
      await video.play();
      for (const [i, time] of [.5, 1.5, 3, 5, 8, 12].entries()) {
        await new Promise(resolve => {
          const timer = setInterval(() => { if (video.currentTime >= time || video.ended) { clearInterval(timer); resolve(); } }, 50);
        });
        const x = (i % 3) * 320, y = Math.floor(i / 3) * 270;
        ctx.drawImage(video, x, y, 320, 240); ctx.fillStyle = '#fff'; ctx.fillText(time + 's', x + 8, y + 256);
      }
      video.pause(); video.remove();
      return canvas.toDataURL('image/png').split(',')[1];
    })()`, 30000);
    await writeFile(new URL('./.wrangler/sample-inspection.png', import.meta.url), Buffer.from(sheet, 'base64'));
    console.log('Practice sample inspection sheet saved.');
  }
  if (process.env.SIGNIT_TEST_SPEECH === '1') {
    const speech = await evaluate(`(async () => {
      try {
        const { PhononTTS } = await import('/vendor/tts/index.js');
        const voice = await PhononTTS.load({lang:'en', device:'cpu', threads:1});
        try { const wav = await voice.synthWav('Hello. This is a local speech test.'); return {bytes: wav.size}; }
        finally { voice.dispose(); }
      } catch (error) { return {error: String(error.message || error)}; }
    })()`, 180000);
    assert.ok(speech?.bytes > 44, 'Local speech synthesis failed: ' + (speech?.error || 'empty audio'));
    console.log('Local speech synthesis passed.');
  }
  if (process.env.SIGNIT_TEST_ZOOM_INIT === '1') {
    const result = await evaluate(`(async () => {
      window.__ZOOM_MEETINGSDK_UI_STATIC_BASE__ = location.origin + '/vendor/zoom/ui/';
      const { default: SDK } = await import('/vendor/zoom/client.js');
      const root = document.createElement('div'); root.style.height = '400px'; document.body.append(root);
      const client = SDK.createClient();
      try {
        const result = await client.init({ zoomAppRoot: root, language: 'en-US',
          assetPath: location.origin + '/vendor/zoom/lib/av', patchJsMedia: true,
          maximumVideosInGalleryView: 4, customize: { video: { defaultViewType: 'gallery' } } });
        return typeof result === 'string' ? result : (result?.reason || result?.type || 'failed');
      } finally { SDK.destroyClient(); root.remove(); }
    })()`);
    assert.equal(result, '', 'Zoom SDK initialization failed');
    const mobile = await evaluate(`(async () => {
      const frame = document.createElement('iframe'); frame.src = '/zoom-frame.html';
      frame.allow = 'camera; microphone; autoplay'; document.body.append(frame);
      await new Promise(resolve => frame.onload = resolve);
      return new Promise(resolve => {
        const timer = setTimeout(() => finish('timeout'), 8000);
        const handler = event => {
          if (event.source === frame.contentWindow && event.data?.channel === 'signit-init-test') finish(event.data.result);
        };
        function finish(result) { clearTimeout(timer); window.removeEventListener('message', handler); frame.remove(); resolve(result); }
        window.addEventListener('message', handler);
        const script = frame.contentDocument.createElement('script'); script.type = 'module';
        script.textContent = \`try {
          const {default: sdk} = await import('/vendor/zoom/mobile.js');
          sdk.setZoomJSLib(location.origin + '/vendor/zoom/lib', '/av');
          sdk.preLoadWasm(); sdk.prepareWebSDK();
          sdk.init({leaveUrl: location.origin + '/meeting-ended.html', patchJsMedia: true, defaultView:'gallery',
            success: () => parent.postMessage({channel:'signit-init-test',result:''}, location.origin),
            error: () => parent.postMessage({channel:'signit-init-test',result:'init failed'}, location.origin)});
        } catch { parent.postMessage({channel:'signit-init-test',result:'exception'}, location.origin); }\`;
        frame.contentDocument.body.append(script);
      });
    })()`);
    assert.equal(mobile, '', 'Zoom client view initialization failed');
  }
  await evaluate("document.querySelector('#settings').click()");
  assert.equal(await evaluate("document.querySelector('dialog[aria-labelledby=prefs-title]').open"), true);
  await evaluate("document.querySelector('[name=debug]').click(); document.querySelector('[name=output-camera]').click(); document.querySelector('[name=output-speech]').click(); document.querySelector('[name=output-chat]').click()");
  assert.equal(await evaluate("document.querySelector('[name=output-camera]').checked || document.querySelector('[name=output-speech]').checked || document.querySelector('[name=output-chat]').checked"), false);
  await evaluate("document.querySelector('.prefs-close').click(); document.querySelector('#practice').click()");
  assert.equal(await evaluate("document.querySelector('#start').disabled"), true);
  await evaluate("document.querySelector('#final').value='Test phrase'; document.querySelector('#final').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelector('#speak').disabled"), true);
  await evaluate("document.querySelector('#leave').click()");
  await until(() => evaluate("!document.querySelector('#home').hidden"));

  await evaluate(`document.querySelector('#settings').click();
    if (!document.querySelector('[name=debug]').checked) document.querySelector('[name=debug]').click();
    for (const name of ['camera', 'speech', 'chat']) {
      const input = document.querySelector('[name=output-' + name + ']');
      if (!input.checked) input.click();
    }`);
  assert.equal(await evaluate("document.querySelector('[name=output-camera]').checked && document.querySelector('[name=output-speech]').checked && document.querySelector('[name=output-chat]').checked"), true);
  await evaluate("document.querySelector('.prefs-close').click(); document.querySelector('#usage').click()");
  assert.match(await evaluate("document.querySelector('dialog[aria-labelledby=prefs-title]').textContent"), /IRIS reported recognition/);
  await evaluate("document.querySelector('.prefs-close').click(); document.querySelector('#practice').click()");
  assert.equal(await evaluate("document.querySelector('#session').hidden"), false);
  await evaluate("document.querySelector('#start').click()");
  assert.match(await evaluate("document.querySelector('#notice').textContent"), /Agree/);
  await evaluate("document.querySelector('#rotate-right').click(); document.querySelector('#rotate-right').click()");
  assert.equal(await evaluate("document.documentElement.dataset.prefsRotation"), '180');
  await evaluate("document.querySelector('#final').value='Test phrase'; document.querySelector('#final').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelector('#speak').disabled"), false);
  await evaluate("document.querySelector('#leave').click()");
  await until(() => evaluate("!document.querySelector('#home').hidden"));
  await evaluate("document.querySelector('#settings').click(); document.querySelector('[name=debug]').click(); document.querySelector('.prefs-close').click(); document.querySelector('#debug-options').click()");
  assert.equal(await evaluate("document.querySelector('#debug-dialog').open"), true);
  if (process.env.SIGNIT_TEST_IRIS === '1') {
    if (!process.env.SIGNIT_TEST_URL) throw new Error('Set SIGNIT_TEST_URL for a live IRIS test.');
    await evaluate(`(() => {
      const Native = window.RTCPeerConnection;
      window.__irisTypes = {}; window.__irisFrames = 0; window.__irisUsage = null;
      window.RTCPeerConnection = class extends Native {
        constructor(...args) { super(...args); window.__irisPeer = this; }
        createDataChannel(...args) {
          const channel = super.createDataChannel(...args);
          channel.addEventListener('message', event => {
            try { const data = JSON.parse(event.data), type = data.type;
              if (/^[a-z_.]{1,60}$/.test(type)) window.__irisTypes[type] = (window.__irisTypes[type] || 0) + 1;
              if (type === 'usage.update' && Number.isFinite(data.usage?.input_seconds)) window.__irisUsage = data.usage.input_seconds;
            } catch {}
          });
          return channel;
        }
      };
      document.querySelector('#mock-video').checked=true;
      document.querySelector('#mock-sample').value='alphabet';
      document.querySelector('#mock-transcript').checked=false;
      document.querySelector('#mock-error').checked=false;
      document.querySelector('#debug-apply').click(); document.querySelector('#practice').click();
      document.querySelector('#rotate-left').click(); document.querySelector('#rotate-left').click();
      document.querySelector('#consent').checked=true; document.querySelector('#start').click();
    })()`);
    const result = await evaluate(`new Promise(resolve => {
      const end = Date.now() + 30000;
      const states = [];
      let cut = false;
      const timer = setInterval(() => {
        const status = document.querySelector('#status').textContent;
        if (states.at(-1) !== status) states.push(status);
        const video = document.querySelector('#video');
        if (status === 'Live' && video.currentTime >= 8 && !cut) {
          cut = true;
          window.__irisPeer?.getStats().then(stats => stats.forEach(s => {
            if (s.type === 'outbound-rtp' && s.kind === 'video') window.__irisFrames = s.framesSent || s.framesEncoded || 0;
          })).catch(() => {});
          video.pause(); video.dispatchEvent(new Event('ended'));
        }
        const final = !!document.querySelector('#final').value.trim();
        if (final || status === 'Off' || Date.now() > end) {
          const notice = document.querySelector('#notice').textContent;
          const activity = document.querySelector('#activity-status').textContent;
          const timing = document.querySelector('#latency-status').hidden ? null : document.querySelector('#latency-status').textContent;
          clearInterval(timer); document.querySelector('#pause').click();
          resolve({status, final, states, notice, activity, timing, usageSeconds: window.__irisUsage,
            eventTypes: window.__irisTypes, frames: window.__irisFrames});
        }
      }, 100);
    })`, 40000);
    console.log('Live IRIS sample:', JSON.stringify(result));
    if (result.eventTypes['usage.update'])
      assert.notEqual(result.usageSeconds, null, 'IRIS usage event did not contain numeric input seconds.');
    if (result.usageSeconds !== null) {
      const displayed = await evaluate(`(() => {
        document.querySelector('#usage').click();
        const row = [...document.querySelectorAll('.prefs-usage dt')].find(el => el.textContent === 'IRIS reported recognition');
        const value = Number.parseFloat(row?.nextElementSibling?.textContent);
        document.querySelector('.prefs-close').click(); return value;
      })()`);
      // The display rounds to one decimal place.
      assert.ok(Math.abs(displayed - result.usageSeconds) <= 0.11, 'IRIS usage was not reflected in the usage view.');
    }
    await evaluate("document.querySelector('#leave').click()");
    await until(() => evaluate("!document.querySelector('#home').hidden"));
    assert.equal(result.final, true, 'Live IRIS did not return a final phrase within the test window.');
    await evaluate("document.querySelector('#debug-options').click()");
  }
  await evaluate("document.querySelector('#mock-video').checked=true; document.querySelector('#mock-transcript').checked=true; document.querySelector('#debug-apply').click(); document.querySelector('#practice').click(); document.querySelector('#start').click()");
  await until(() => evaluate("document.querySelector('#final').value === 'Hello from the test.'"));
  assert.equal(await evaluate("!document.querySelector('#debug-banner').hidden"), true);
  await evaluate("document.querySelector('#leave').click()");
  await until(() => evaluate("!document.querySelector('#home').hidden"));
  if (zoomMeeting) {
    // A native Zoom host can receive the message in an attended acceptance test.
    const hostReceiver = process.env.SIGNIT_TEST_ZOOM_HOST_RECEIVER === '1';
    const other = hostReceiver ? null : await isolatedPage(target);
    const marker = 'SignIt automated test ' + Math.random().toString(36).slice(2, 9);
    const setup = name => `(() => {
      document.querySelector('#meeting').value = ${JSON.stringify(zoomMeeting)};
      document.querySelector('#meeting').dispatchEvent(new Event('input'));
      document.querySelector('#name').value = ${JSON.stringify(name)};
      document.querySelector('#password').value = ${JSON.stringify(process.env.SIGNIT_TEST_ZOOM_PASSWORD || '')};
      document.querySelector('#join-form').requestSubmit();
      document.querySelector('#preview-consent').click(); document.querySelector('#preview-join').click();
    })()`;
    const waitForJoin = async run => {
      let state;
      try {
        state = await until(async () => {
          const status = await run("document.querySelector('#zoom-status').textContent");
          return ['Connected', 'Join failed', 'Disconnected'].includes(status) && status;
        }, 90000);
      } catch (error) {
        const probe = await run('window.__admissionProbe || null').catch(() => null);
        const status = await run("document.querySelector('#zoom-status')?.textContent").catch(() => 'unknown');
        const safeStatus = ['Connecting', 'Waiting for admission', 'Join failed', 'Disconnected', 'Reconnecting'].includes(status) ? status : 'unknown';
        if (probe === null || (typeof probe === 'object' && Object.keys(probe).every(k => ['meeting', 'user', 'hold', 'error'].includes(k)) &&
            Object.values(probe).every(v => v === null || typeof v === 'boolean')))
          throw new Error('Admission probe: ' + JSON.stringify(probe) + ' status: ' + safeStatus);
        throw error;
      }
      if (state !== 'Connected') {
        const notice = await run("document.querySelector('#notice').textContent");
        const code = String(notice).match(/\b\d{3,5}\b/)?.[0];
        const stage = String(notice).startsWith('Zoom initialization:') ? 'init' :
          String(notice).startsWith('Zoom join:') ? 'join' :
          String(notice).startsWith('Zoom SDK loading:') ? 'load' :
          String(notice).startsWith('Zoom client creation:') ? 'create' :
          String(notice).startsWith('Zoom event registration:') ? 'events' : 'other';
        const categories = [
          ['authentication', /signature|authentication|credential|jwt|sdk key|token/i],
          ['external-access', /external|marketplace|publish|review/i],
          ['passcode', /passcode|password/i], ['admission', /waiting|admit/i],
          ['meeting-unavailable', /not found|does not exist|not started|expired|ended/i],
          ['network', /network|connect|timeout|fetch/i], ['browser', /version|unsupported|browser/i],
          ['parameters', /invalid.param/i], ['permission', /permission|privilege|not allowed|denied/i],
          ['sdk-rejection', /Zoom rejected the request/i], ['runtime', /undefined|null|not a function|cannot read/i],
          ['internal', /internal|unexpected|unknown error/i],
        ];
        const category = categories.find(([, pattern]) => pattern.test(String(notice)))?.[0] || 'unknown';
        const signature = await run('window.__signatureStatus || 0');
        const property = String(notice).match(/reading '(createClient|on|init|join|destroyClient|default|subtle|userId)'/)?.[1];
        throw new Error('Real Zoom join failed (' + stage + '-' + category + ', signature HTTP ' + Number(signature) +
          (code ? ', SDK code ' + code : '') + (property ? ', property ' + property : '') + ').');
      }
    };
    try {
      zoomPhase = 'prepare';
      await evaluate(`(() => {
        const original = window.fetch;
        window.fetch = async (...args) => {
          const response = await original(...args);
          if (args[0] === '/api/zoom-signature') window.__signatureStatus = response.status;
          return response;
        };
      })()`);
      await evaluate(`(async () => {
        const { ZoomSession } = await import('/zoom.js');
        const check = ZoomSession.prototype.checkAdmission;
        ZoomSession.prototype.checkAdmission = function(...args) {
          try {
            const info = this.client?.getCurrentMeetingInfo(), user = this.client?.getCurrentUser();
            window.__admissionProbe = { meeting: info?.isInMeeting === true, user: !!user,
              hold: typeof user?.isHold === 'boolean' ? user.isHold : null };
          } catch { window.__admissionProbe = { error: true }; }
          return check.apply(this, args);
        };
      })()`);
      zoomPhase = 'join-a';
      await evaluate(setup('SignIt test A'));
      await waitForJoin(evaluate);
      console.log('Real Zoom participant A connected.');
      if (other) {
        zoomPhase = 'join-b';
        await other.evaluate(setup('SignIt test B'));
        await waitForJoin(other.evaluate);
        console.log('Real Zoom participant B connected.');
      }
      zoomPhase = 'mock-signing';
      await evaluate("document.querySelector('#start').click()");
      await until(() => evaluate("document.querySelector('#final').value === 'Hello from the test.'"));
      await evaluate("document.querySelector('#pause').click()");
      console.log('Mock signing produced a reviewable phrase in the real meeting.');
      if (process.env.SIGNIT_TEST_ZOOM_SEND === '1') {
        zoomPhase = 'chat';
        await evaluate(`window.__confirmCount = 0; window.confirm = () => { window.__confirmCount++; return true; };
          document.querySelector('#final').value = ${JSON.stringify(marker)};
          document.querySelector('#final').dispatchEvent(new Event('input'));
          document.querySelector('#send').click()`);
        let received = false;
        try {
          await until(async () => {
            if (other) received = await other.evaluate(`(() => {
              const list = document.querySelector('#messages');
              if (list.textContent.includes(${JSON.stringify(marker)})) return true;
              const button = list.querySelector('button[aria-expanded="false"]');
              if (button) button.click();
              return list.textContent.includes(${JSON.stringify(marker)});
            })()`);
            const confirmed = await evaluate("document.querySelector('#notice').textContent.startsWith('Sent to')");
            return (hostReceiver || received) && confirmed;
          }, 18000);
        } catch {
          if (received) throw new Error('Real Zoom chat failed (received-without-confirmation).');
          const reason = await evaluate(`(() => {
            const notice = document.querySelector('#notice').textContent;
            if (document.querySelector('#send').disabled) return 'disabled';
            for (const code of [7001, 7002, 7003]) {
              if (notice.includes('(' + code + ')')) return 'sdk-' + code;
            }
            for (const reason of ['permission', 'meeting-state', 'parameters', 'timeout', 'network', 'internal', 'sdk']) {
              if (notice.includes('Zoom chat failed (' + reason + ')')) return reason;
            }
            if (/confirm/i.test(notice)) return 'unconfirmed';
            if (/permission|host/i.test(notice)) return 'permission';
            if (/join/i.test(notice)) return 'disconnected';
            if (/not a function|undefined|null|cannot read/i.test(notice)) return 'runtime';
            if (/unavailable|failed|error|reject/i.test(notice)) return 'sdk-error';
            if (/paused/i.test(notice)) return 'unchanged';
            return 'no-confirmation';
          })()`);
          const confirmations = await evaluate('window.__confirmCount || 0');
          const diagnostic = await evaluate(`(() => {
            const m = document.querySelector('#notice').textContent.match(/\\[Zoom ([A-Z_]{2,60})(?: (\\d{1,5}))?\\]/);
            return m ? m.slice(1).filter(Boolean).join('-').toLowerCase().replace(/_/g, '-') : '';
          })()`);
          throw new Error('Real Zoom chat failed (send-' + reason + (diagnostic ? '-' + diagnostic : '') + '-confirmations-' + Number(confirmations) + ').');
        }
        console.log('Zoom confirmed the chat send.');
        if (other) console.log('Confirmed chat reached the second real Zoom participant.');
      }
    } finally {
      await evaluate("document.querySelector('#leave').click()").catch(() => {});
      if (other) {
        await other.evaluate("document.querySelector('#leave').click()").catch(() => {});
        await other.close();
      }
    }
  }
  if (!zoomMeeting) {
  if (!process.env.SIGNIT_TEST_URL) {
    await evaluate("document.querySelector('#meeting').value='1234567890'; document.querySelector('#join-form').requestSubmit()");
    assert.equal(await evaluate("document.querySelector('#join-preview').open && document.querySelector('#preview-join').disabled"), true);
    if (process.env.SIGNIT_TEST_CAMERA === '1') {
      await evaluate("document.querySelector('#preview-camera').click()");
      await until(() => evaluate("!document.querySelector('#preview-video').hidden"));
      await evaluate("window.__previewTrack=document.querySelector('#preview-video').srcObject.getVideoTracks()[0]");
    }
    await evaluate("document.querySelector('#preview-cancel').click(); document.querySelector('#join-form').requestSubmit()");
    if (process.env.SIGNIT_TEST_CAMERA === '1')
      await until(() => evaluate("window.__previewTrack.readyState === 'ended'"));
    await evaluate("document.querySelector('#preview-consent').click(); document.querySelector('#preview-join').click()");
    await until(() => evaluate("document.querySelector('#zoom-status').textContent === 'Join failed'"));
    assert.match(await evaluate("document.querySelector('#notice').textContent"), /Zoom is not configured/);
    assert.equal(await evaluate("document.querySelector('#join-retry').hidden"), false);
    await evaluate("document.querySelector('#leave').click()");
    await until(() => evaluate("!document.querySelector('#home').hidden"));

    if (process.env.SIGNIT_TEST_ZOOM_INIT !== '1') {
      // The real SDK initialization test imports the same module, so run this
      // isolated adapter check only in the local UI test.
      useTestZoom = true;
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
      await evaluate(`window.__fetch = window.fetch; window.fetch = (url, options) => url === '/api/zoom-signature'
        ? Promise.resolve(Response.json({ signature: 'test-only' })) : window.__fetch(url, options);
        document.querySelector('#meeting').value='https://zoom.us/j/1234567890';
        document.querySelector('#join-form').requestSubmit();
        document.querySelector('#preview-consent').click(); document.querySelector('#preview-join').click()`);
      await until(() => evaluate("document.querySelector('#zoom-status').textContent === 'Connected'"));
      assert.equal(await evaluate("window.__testZoom.galleryLimit"), 4);
      assert.equal(await evaluate("window.__testZoom.initialView"), 'gallery');
      await evaluate("document.querySelector('#show-gallery').click(); document.querySelector('#show-speaker').click()");
      await until(() => evaluate("window.__testZoom.views.length === 2"));
      assert.deepEqual(await evaluate("window.__testZoom.views"), ['gallery', 'speaker']);
      await evaluate("document.querySelector('#leave').click(); window.fetch = window.__fetch");
      await until(() => evaluate("!document.querySelector('#home').hidden"));
      useTestZoom = false;
      console.log('Desktop gallery controls passed with a test-only SDK adapter.');
    }

    // Exercise the mobile shell without calling Zoom or using credentials.
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.pathname === '/zoom-frame.html') {
        let pins = [];
        window.addEventListener('message', event => {
          if (event.origin !== location.origin || event.source !== parent || event.data?.channel !== 'signit-zoom') return;
          if (event.data.type === 'join' || event.data.type === 'leave') {
            event.stopImmediatePropagation();
            if (event.data.type === 'join') parent.postMessage({ channel:'test-adapter', type:'joined-options',
              meetingNumber:event.data.options.meetingNumber, userName:event.data.options.userName,
              hasPassword:!!event.data.options.password }, location.origin);
            parent.postMessage({ channel: 'signit-zoom', type: 'status', value: 'Waiting for admission' }, location.origin);
            if (event.data.type === 'leave') parent.postMessage({ channel: 'signit-zoom', type: 'left' }, location.origin);
          }
          if (event.data.type === 'send') {
            event.stopImmediatePropagation();
            parent.postMessage({ channel:'test-adapter', type:'sent', recipient:event.data.recipient }, location.origin);
            parent.postMessage({ channel: 'signit-zoom', type: 'sent' }, location.origin);
          }
          if (event.data.type === 'test-connected') {
            event.stopImmediatePropagation();
            parent.postMessage({ channel: 'signit-zoom', type: 'status', value: 'Connected' }, location.origin);
            parent.postMessage({ channel:'signit-zoom', type:'participants', value:[2,3,4,5,6].map(id => ({id,name:id === 2 ? 'Pat' : 'Person ' + id,video:true})) }, location.origin);
          }
          if (event.data.type === 'test-reconnecting') {
            event.stopImmediatePropagation();
            parent.postMessage({ channel:'signit-zoom', type:'status', value:'Reconnecting' }, location.origin);
          }
          if (['refresh-pins', 'pin', 'set-pins'].includes(event.data.type)) {
            event.stopImmediatePropagation();
            if (event.data.type === 'pin') pins = event.data.remove ? pins.filter(id => id !== event.data.id) : [...pins, event.data.id];
            if (event.data.type === 'set-pins') pins = [...event.data.ids];
            window.__testPins = [...pins];
            parent.postMessage({ channel:'signit-zoom', type:'pins', value:pins }, location.origin);
            if (event.data.type !== 'refresh-pins') parent.postMessage({ channel:'signit-zoom', type:'pin-result',
              value:{requestId:event.data.requestId, ok:true} }, location.origin);
          }
          if (event.data.type === 'test-departed') {
            event.stopImmediatePropagation();
            parent.postMessage({ channel:'signit-zoom', type:'participants', value:[] }, location.origin);
          }
          if (event.data.type === 'test-chat') {
            event.stopImmediatePropagation();
            parent.postMessage({ channel:'signit-zoom', type:'message', value:{ message:'Private test text',
              sender:{name:'Pat'}, receiver:{name:'You',userId:1} } }, location.origin);
          }
        }, true);
      }` });
    await evaluate(`window.__fetch = window.fetch; window.fetch = (url, options) => url === '/api/zoom-signature'
      ? Promise.resolve(Response.json({ signature: 'test-only' })) : window.__fetch(url, options);
      window.addEventListener('message', event => { if (event.data?.channel === 'test-adapter' && event.data.type === 'joined-options') window.__joinOptions = event.data; });
      document.querySelector('#meeting').value='https://zoom.us/j/1234567890';
      document.querySelector('#name').value='Test signer'; document.querySelector('#join-form').requestSubmit();
      document.querySelector('#preview-consent').click(); document.querySelector('#preview-join').click()`);
    await until(() => evaluate("document.querySelector('#zoom-status').textContent === 'Waiting for admission'"));
    await until(() => evaluate('!!window.__joinOptions'));
    assert.deepEqual(await evaluate('window.__joinOptions'), { channel:'test-adapter', type:'joined-options',
      meetingNumber:'1234567890', userName:'Test signer', hasPassword:false });
    assert.equal(await evaluate("document.body.classList.contains('zoom-client') && ['#zoom-root iframe','.camera-card','.translation'].every(s => document.querySelector(s).getBoundingClientRect().height > 0)"), true);
    await evaluate("document.querySelector('#simple-view').click()");
    assert.equal(await evaluate("document.body.classList.contains('simplified') && getComputedStyle(document.querySelector('#rotate-left').parentElement).display === 'none' && getComputedStyle(document.querySelector('#simple-live')).display !== 'none'"), true);
      assert.equal(await evaluate(`(() => {
        const interim = document.querySelector('#interim');
        interim.hidden = false;
        const visible = ['#activity-status', '#interim'].every(s => document.querySelector(s).getBoundingClientRect().height > 0);
        interim.hidden = true;
        return visible;
      })()`), true, 'Simplified view must show signing activity and interim captions.');
    await evaluate("document.querySelector('#simple-view').click(); document.querySelector('#speaker').click()");
    assert.equal(await evaluate("!document.body.classList.contains('simplified') && document.querySelector('#speech-setup').open"), true);
    await evaluate("document.querySelector('#speech-close').click()");
    await evaluate(`(() => {
      const frame = document.querySelector('#zoom-root iframe');
      frame.contentWindow.postMessage({ channel:'signit-zoom', type:'test-connected' }, location.origin);
      window.confirm = () => true;
      window.addEventListener('message', event => { if (event.data?.channel === 'test-adapter') window.__recipient = event.data.recipient; });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        getVoices: () => [{ lang:'en-US', localService:true }], cancel() {}, addEventListener() {},
        speak: utterance => { window.__spoken = utterance.text; setTimeout(() => utterance.onend(), 0); }
      } });
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      document.querySelector('#device-speech').disabled = false;
      document.querySelector('#device-speech').click();
      document.querySelector('#final').value = 'Local test';
      document.querySelector('#final').dispatchEvent(new Event('input'));
    })()`);
    await until(() => evaluate("document.querySelector('#zoom-status').textContent === 'Connected'"));
    assert.equal(await evaluate("!document.querySelector('#mobile-gallery-hint').hidden && document.querySelector('#zoom-view-controls').hidden"), true);
    await until(() => evaluate("document.querySelector('#recipient option[value=\"2\"]') !== null"));
    await evaluate("document.querySelector('#participants-details').open=true");
    await until(() => evaluate("document.querySelector('#participant-list').children.length === 4"));
    await evaluate("document.querySelector('#participants-next').click()");
    await until(() => evaluate("document.querySelector('#zoom-root iframe').contentWindow.__testPins?.join(',') === '6'"));
    assert.match(await evaluate("document.querySelector('#participants-page').textContent"), /Page 2 of 2/);
    await until(() => evaluate("!document.querySelector('#participants-prev').disabled"));
    await evaluate("document.querySelector('#participants-prev').click()");
    await until(() => evaluate("document.querySelector('#zoom-root iframe').contentWindow.__testPins?.join(',') === '2,3,4,5' && !document.querySelector('#participant-list button').disabled"));
    await evaluate("document.querySelector('#participant-list button').click()");
    await until(() => evaluate("document.querySelector('#participant-list button').textContent === 'Unpin'"));
    await evaluate("document.querySelector('#zoom-root iframe').contentWindow.postMessage({channel:'signit-zoom',type:'test-chat'}, location.origin)");
    await until(() => evaluate("document.querySelector('#messages button') !== null"));
    assert.equal(await evaluate("document.querySelector('#messages').textContent.includes('Private test text')"), false);
    await evaluate("document.querySelector('#messages button').click()");
    assert.equal(await evaluate("document.querySelector('#messages').textContent.includes('Private test text')"), true);
    await evaluate("document.querySelector('#messages button').click()");
    assert.equal(await evaluate("document.querySelector('#messages').textContent.includes('Private test text')"), false);
    await evaluate("document.querySelector('#recipient').value='2'; document.querySelector('#recipient').dispatchEvent(new Event('change'))");
    assert.match(await evaluate("document.querySelector('#audience').textContent"), /Pat/);
    assert.equal(await evaluate("document.querySelector('#both').textContent"), 'Send + play');
    await evaluate("document.querySelector('#both').click()");
    await until(() => evaluate("window.__spoken === 'Local test'"));
    assert.equal(await evaluate('window.__recipient'), 2);
    await evaluate("document.querySelector('#zoom-root iframe').contentWindow.postMessage({channel:'signit-zoom',type:'test-departed'}, location.origin)");
    await until(() => evaluate("document.querySelector('#send').disabled"));
    assert.equal(await evaluate("document.querySelector('#recipient').value"), '2');
    await evaluate("Object.defineProperty(navigator,'onLine',{configurable:true,value:false}); window.dispatchEvent(new Event('offline'))");
    assert.equal(await evaluate("document.querySelector('#network-status').hidden"), false);
    await evaluate("delete navigator.onLine; window.dispatchEvent(new Event('online')); document.querySelector('#zoom-root iframe').contentWindow.postMessage({channel:'signit-zoom',type:'test-reconnecting'}, location.origin)");
    await until(() => evaluate("document.querySelector('#zoom-status').textContent.includes('Reconnecting')"));
    await evaluate("document.querySelector('#leave').click()");
    await until(() => evaluate("!document.querySelector('#home').hidden && !document.body.classList.contains('zoom-client')"));
    await evaluate("window.fetch = window.__fetch");
    console.log('Mobile meeting shell and cancellation passed with a test-only SDK message adapter.');
  }
  assert.deepEqual(exceptions, []);
  console.log('Browser smoke passed: settings, usage, practice, consent, rotation and review.');
  } else {
    console.log('Real Zoom acceptance checks passed.');
  }
} catch (error) {
  if (zoomMeeting) {
    const message = String(error?.message || 'Zoom test failed.');
    const admission = message.match(/^Admission probe: (null|\{[a-z":,]+\}) status: ([A-Za-z ]+)$/);
    const join = message.match(/^Real Zoom join failed \([a-z0-9 ,:-]+\)/);
    const chat = message.match(/^Real Zoom chat failed \([a-z0-9-]+\)/);
    const reason = admission ? 'admission-timeout ' + admission.slice(1).join(' ') :
      join ? join[0] : chat ? chat[0] : 'test-step-failed';
    throw new Error('Zoom acceptance failed (' + zoomPhase + ': ' + reason + ').');
  }
  if (browserErrors) console.error(browserErrors);
  throw error;
} finally {
  for (const socket of extraSockets) socket.close();
  ws?.close(); browser?.kill(); server.close();
  await sleep(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
