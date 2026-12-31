import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initPreferences, normalizePreferences } from './public/preferences.js';

test('normalization accepts only supported settings and counters', () => {
  const prefs = normalizePreferences({
    theme: 'dark', textSize: 'large', rotation: 90, debug: true,
    outputs: { camera: false, speech: true, chat: true },
    profile: { name: 'A'.repeat(90), language: 'en-GB', transcript: 'private' },
    usage: { recognitionSeconds: 12.5, detectionSeconds: -2, teamsSeconds: Infinity, messages: '3' },
    credits: NaN, video: 'private',
  });
  assert.deepEqual(prefs, {
    theme: 'dark', textSize: 'large', rotation: 90, debug: true,
    outputs: { camera: false, speech: true, chat: true },
    profile: { name: 'A'.repeat(60), language: 'en-GB' },
    usage: { recognitionSeconds: 12.5, reportedRecognitionSeconds: 0, estimatedRecognitionSeconds: 0, unreportedSessions: 0,
      detectionSeconds: 0, teamsSeconds: 0, messages: 0, teamsMessages: 0 }, credits: 0,
  });
  assert.equal(normalizePreferences({ theme: '__proto__', rotation: 45 }).rotation, 0);
  assert.deepEqual(normalizePreferences({ debug: false, outputs: { camera: false, speech: false, chat: false } }).outputs,
    { camera: true, speech: true, chat: true });
});

test('record persists only recognized positive counters and exposes independent snapshots', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const root = { dataset: {} }, changes = [];
  globalThis.window = { localStorage: storage, addEventListener() {} };
  globalThis.document = { documentElement: root };
  try {
    const prefs = initPreferences({ onChange: (value, reason) => changes.push([value, reason]) });
    prefs.record({ recognitionSeconds: 2.5, detectionSeconds: -1, messages: 1, transcript: 'private' });
    const snapshot = prefs.get();
    snapshot.usage.messages = 99;
    assert.equal(prefs.get().usage.messages, 1);
    assert.equal(root.dataset.theme, 'system');
    assert.equal(root.dataset.prefsRotation, '0');
    assert.equal(changes[0][1], 'usage');
    assert.equal([...values.values()][0].includes('private'), false);
    assert.equal(initPreferences().get().usage.recognitionSeconds, 2.5);
  } finally { delete globalThis.window; delete globalThis.document; }
});

test('storage failures leave preferences usable in memory', () => {
  globalThis.window = { get localStorage() { throw new Error('blocked'); }, addEventListener() {} };
  globalThis.document = { documentElement: { dataset: {} } };
  try {
    const prefs = initPreferences();
    prefs.record({ teamsSeconds: 3 });
    assert.equal(prefs.get().usage.teamsSeconds, 3);
  } finally { delete globalThis.window; delete globalThis.document; }
});
