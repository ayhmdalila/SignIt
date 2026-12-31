import test from 'node:test';
import assert from 'node:assert/strict';
import { selfMedia, canToggleMic } from './public/zoom-self-media.js';
import { ZoomSession } from './public/zoom.js';

test('only enables microphone control for a known computer-audio user', () => {
  assert.equal(selfMedia({}), null);
  const media = selfMedia({ result: { userId: 7, audio: 'computer', muted: true, video: false } });
  assert.deepEqual(media, { id: 7, audio: 'computer', muted: true, video: false });
  assert.equal(canToggleMic(media), true);
  assert.equal(canToggleMic({ ...media, audio: 'phone' }), false);
  assert.equal(canToggleMic({ ...media, muted: null }), false);
});
test('requests mute only for the current connected user and surfaces SDK denial', async () => {
  const session = new ZoomSession({});
  await assert.rejects(session.setMuted(true), /Connect Zoom/);
  const user = { userId: 7, audio: 'computer', muted: false, video: true };
  let call;
  session.connected = true;
  session.client = { getCurrentUser: () => user, mute: async (...args) => { call = args; user.muted = args[0]; return ''; } };
  session.refreshMedia(); await session.setMuted(true);
  assert.deepEqual(call, [true, 7]); assert.equal(session.media.muted, true);
  session.client.mute = async () => ({ type: 'INSUFFICIENT_PRIVILEGES' });
  await assert.rejects(session.setMuted(false), /Zoom microphone/);
});
