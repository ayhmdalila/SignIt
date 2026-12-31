import test from 'node:test';
import assert from 'node:assert/strict';
import { ClipSession, mp4Type } from './public/clip-session.js';

class Recorder {
  static isTypeSupported(type) { return type === 'video/mp4'; }
  constructor() { this.state = 'inactive'; }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['clip']) });
    this.onstop?.();
  }
}
function fixture(fetcher) {
  let stopped = 0;
  const camera = { getTracks: () => [{ stop: () => stopped++ }] };
  const video = { play: async () => {}, pause() {}, load() {}, removeAttribute() {} };
  const states = [], results = [], errors = [];
  const clip = new ClipSession({ video, placeholder: {}, rotation: () => 0, Recorder,
    devices: { getUserMedia: async options => { assert.equal(options.audio, false); return camera; } },
    urls: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, fetcher,
    state: state => states.push(state), result: (...args) => results.push(args), error: error => errors.push(error) });
  return { clip, states, results, errors, stopped: () => stopped };
}

test('records and reviews locally before any explicit upload', async () => {
  let calls = 0;
  const f = fixture(async (path, options) => {
    calls++; assert.equal(path, '/api/clip'); assert.equal(options.body.type, 'video/mp4');
    return Response.json({ text: 'Hello', seconds: 2 });
  });
  assert.equal(mp4Type(Recorder), 'video/mp4');
  await f.clip.record();
  assert.equal(f.states.at(-1), 'Recording clip');
  f.clip.finish();
  assert.equal(f.states.at(-1), 'Clip ready');
  assert.equal(calls, 0);
  assert.equal(f.stopped(), 1);
  await f.clip.translate();
  assert.equal(calls, 1);
  assert.equal(f.results[0][0], 'Hello');
  assert.equal(f.results[0][1], 2);
  assert.equal(f.states.at(-1), 'Off');
  assert.deepEqual(f.errors, []);
});

test('discard never uploads a recording', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; });
  await f.clip.record(); f.clip.stop(); await f.clip.translate();
  assert.equal(calls, 0);
  assert.equal(f.stopped(), 1);
  assert.equal(f.states.at(-1), 'Off');
});

test('unsupported MP4 recording fails without opening the camera', async () => {
  const f = fixture(); f.clip.Recorder = undefined;
  await assert.rejects(f.clip.record(), /cannot record MP4/);
  assert.equal(f.stopped(), 0);
});

test('preserves provider errors instead of reporting every failure as a timeout', async () => {
  const f = fixture(async () => Response.json({ error: 'Live recognition is not configured.' }, { status: 503 }));
  await f.clip.record(); f.clip.finish(); await f.clip.translate();
  assert.deepEqual(f.errors, ['Live recognition is not configured.']);
  assert.equal(f.states.at(-1), 'Off');
});
