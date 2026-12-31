import test from 'node:test';
import assert from 'node:assert/strict';
import { attachSigningTracks, iceFragment, IrisSession, outboundVideoCounters, providerErrorMessage } from './public/iris.js';

test('offers a silent audio section before the outgoing signing video', () => {
  const calls = [], track = {};
  const stream = { getVideoTracks: () => [track] };
  attachSigningTracks({ addTransceiver: (...args) => calls.push(args), addTrack: (...args) => calls.push(args) }, stream);
  assert.deepEqual(calls, [['audio'], [track, stream]]);
});

test('reports only outgoing video frame counters', () => {
  assert.equal(outboundVideoCounters(new Map()), null);
  const reports = new Map([
    ['audio', { type: 'outbound-rtp', kind: 'audio', bytesSent: 500 }],
    ['video', { type: 'outbound-rtp', kind: 'video', framesSent: 15, bytesSent: 900 }],
    ['inbound', { type: 'inbound-rtp', kind: 'video', framesSent: 200 }],
  ]);
  assert.deepEqual(outboundVideoCounters(reports), { frames: 15, bytes: 900 });
});

test('provider failures have safe actionable messages', () => {
  assert.match(providerErrorMessage('insufficient_credits'), /credits/);
  assert.match(providerErrorMessage('unknown private message'), /could not continue/);
});

test('groups ICE candidates by media section and rejects injected lines', () => {
  const pc = { getTransceivers: () => [{ mid: '1', receiver: { track: { kind: 'video' } } }] };
  const fragment = iceFragment([
    { sdpMid: '1', candidate: 'candidate:123' },
    { sdpMid: '1', candidate: 'candidate:bad\r\na=injected' }, null,
  ], pc);
  assert.equal(fragment, 'm=video 9 UDP/TLS/RTP/SAVPF 0\r\na=mid:1\r\na=candidate:123\r\na=end-of-candidates\r\n');
});

test('retries an admitted IRIS session once and cancels retries when paused', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const peers = [], states = [], errors = [];
  let sessions = 0;
  const track = { stop() {} }, stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  class Canvas { getContext() { return {}; } captureStream() { return stream; } }
  class Peer {
    constructor() { peers.push(this); }
    addTransceiver() {}
    addTrack() {}
    createDataChannel() { return this.channel = { close() { this.onclose?.(); } }; }
    async createOffer() { return { sdp: 'v=0' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription() {}
    close() {}
  }
  const globals = { HTMLCanvasElement: Canvas, RTCPeerConnection: Peer,
    navigator: { onLine: true, mediaDevices: { getUserMedia: async () => stream } },
    document: { createElement: () => new Canvas() },
    fetch: async path => path === '/api/session'
      ? (sessions++, Response.json({ clientSecret: 'test', iceServers: [] }))
      : new Response('v=0', { headers: { 'X-Call-Id': 'call_test' } }) };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const video = { videoWidth: 0, async play() {}, pause() {}, removeAttribute() {}, load() {} };
  const iris = new IrisSession({ video, placeholder: {}, rotation: () => 0,
    state: state => states.push(state), error: error => errors.push(error), event() {} });
  t.after(() => iris.stop());
  await iris.start();
  const admit = peer => peer.channel.onmessage({ data: JSON.stringify({ type: 'session.admitted' }) });
  const fail = peer => { peer.connectionState = 'failed'; peer.onconnectionstatechange(); };
  admit(peers[0]); fail(peers[0]);
  assert.match(states.at(-1), /Reconnecting once/);
  t.mock.timers.tick(2000); await new Promise(setImmediate);
  assert.equal(sessions, 2);
  admit(peers[1]); fail(peers[1]);
  assert.equal(states.at(-1), 'Off'); assert.match(errors.at(-1), /disconnected/);
  await iris.start(); admit(peers[2]); fail(peers[2]); iris.stop();
  t.mock.timers.tick(2000); await new Promise(setImmediate);
  assert.equal(sessions, 3);
});
