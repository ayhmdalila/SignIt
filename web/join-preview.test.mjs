import test from 'node:test';
import assert from 'node:assert/strict';
import { JoinPreview } from './public/join-preview.js';

function fixture(getMedia, play = async () => {}) {
  const states = [], video = { srcObject: null, play };
  const preview = new JoinPreview({ video, getMedia, state: (...args) => states.push(args) });
  return { preview, video, states };
}
function camera() {
  let stops = 0;
  return { stream: { getTracks: () => [{ stop: () => stops++ }] }, stops: () => stops };
}

test('preview requests video only and releases it on stop', async () => {
  const cam = camera(); let constraints;
  const { preview, video, states } = fixture(async value => { constraints = value; return cam.stream; });
  await preview.start();
  assert.equal(constraints.audio, false);
  assert.equal(constraints.video.frameRate.ideal, 15);
  assert.equal(video.srcObject, cam.stream);
  assert.equal(states.at(-1)[0], 'on');
  preview.stop();
  assert.equal(cam.stops(), 1);
  assert.equal(video.srcObject, null);
});

test('closing while permission is pending releases the late camera stream', async () => {
  const cam = camera(); let resolve;
  const { preview, video, states } = fixture(() => new Promise(r => { resolve = r; }));
  const start = preview.start();
  preview.stop(); resolve(cam.stream); await start;
  assert.equal(cam.stops(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(states.at(-1)[0], 'off');
});

test('denied permission and playback failure release resources', async () => {
  const denied = fixture(async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); });
  await denied.preview.start();
  assert.match(denied.states.at(-1)[1], /denied/);
  const cam = camera();
  const failed = fixture(async () => cam.stream, async () => { throw new Error(); });
  await failed.preview.start();
  assert.equal(cam.stops(), 1);
  assert.equal(failed.video.srcObject, null);
  assert.equal(failed.states.at(-1)[0], 'error');
});
