import test from 'node:test';
import assert from 'node:assert/strict';
import { validPinList, samePins, replacePins } from './public/zoom-pins.js';
import { ZoomSession } from './public/zoom.js';
import { applyFramePins } from './public/zoom-frame-pins.js';

test('validates unique camera selections and compares without order', () => {
  assert.equal(validPinList([1, 2, 3, 4]), true);
  for (const value of [[1, 1], [0], [1, 2, 3, 4, 5], ['1'], null]) assert.equal(validPinList(value), false);
  assert.equal(samePins([1, 2], [2, 1]), true);
  assert.equal(samePins([1], [2]), false);
});

test('restores previous pins after a rejected page', async () => {
  let pins = [1, 2];
  await assert.rejects(replacePins([...pins], [3, 4], async () => { pins = []; }, async id => {
    if (id === 4) throw new Error('host restriction');
    pins.push(id);
  }), /Multiple pins/);
  assert.deepEqual(pins, [1, 2]);
});

test('requests the gallery and replaces pins only for current video participants', async () => {
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([1, 2, 3, 4, 5].map(id => ({ id, video: id !== 5 })));
  let pins = [1]; const views = [];
  session.client = { getPinList: () => [...pins], setViewType: async view => { views.push(view); return ''; },
    removeAllPins: async () => { pins = []; return ''; }, addPin: async id => { pins.push(id); return ''; } };
  session.refreshPins();
  await session.setGalleryPins([2, 3, 4]);
  assert.deepEqual(session.pins, [2, 3, 4]);
  assert.deepEqual(views, ['gallery']);
  await assert.rejects(session.setGalleryPins([5]), /no longer available/);
  session.client.addPin = async id => { if (id === 1) throw new Error('denied'); pins.push(id); return ''; };
  await assert.rejects(session.setGalleryPins([1]), /Multiple pins/);
  assert.deepEqual(session.pins, [2, 3, 4]);
});

test('mobile SDK confirms the page and restores pins when multiple pins are replaced', async () => {
  let pins = [1], singlePinOnly = false;
  const sdk = { getPinList: () => [...pins], operatePin: ({ operate, userId, success, error }) => {
    if (operate === 'remove') {
      if (!pins.includes(userId)) { error(); return; }
      pins = pins.filter(id => id !== userId);
    } else pins = singlePinOnly ? [userId] : [...pins, userId];
    success();
  } };
  assert.deepEqual(await applyFramePins(sdk, [2, 3]), [2, 3]);
  singlePinOnly = true;
  await assert.rejects(applyFramePins(sdk, [4, 5]), /Multiple pins/);
  // The host no longer permits multiple pins, so restoration is best effort.
  assert.deepEqual(pins, [3]);
});

test('desktop detects silent pin replacement and attempts to restore the prior view', async () => {
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([1, 2, 3].map(id => ({ id, video: true })));
  let pins = [1];
  session.client = { getPinList: () => [...pins], setViewType: async () => '',
    removeAllPins: async () => { pins = []; return ''; },
    addPin: async id => { pins = [id]; return ''; } };
  session.refreshPins();
  await assert.rejects(session.setGalleryPins([2, 3]), /Multiple pins/);
  assert.deepEqual(session.pins, [1]);
});

test('a gallery request cannot change a newly joined meeting after leaving', async () => {
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([{ id: 2, video: true }]);
  let finishView, oldCalls = 0, newCalls = 0;
  session.client = { setViewType: () => new Promise(resolve => { finishView = resolve; }),
    removeAllPins: async () => { oldCalls++; return ''; } };
  const result = session.setGalleryPins([2]);
  session.generation++; session.client = { removeAllPins: async () => { newCalls++; return ''; } };
  finishView('');
  await assert.rejects(result, /Meeting closed/);
  assert.equal(oldCalls, 0); assert.equal(newCalls, 0);
});
