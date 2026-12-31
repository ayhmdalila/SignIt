import test from 'node:test';
import assert from 'node:assert/strict';
import { isMeetingAdmitted, ZoomSession } from './public/zoom.js';

test('requires explicit SDK meeting admission', () => {
  assert.equal(isMeetingAdmitted(null), false);
  assert.equal(isMeetingAdmitted({ getCurrentMeetingInfo: () => { throw Error(); } }), false);
  assert.equal(isMeetingAdmitted({ getCurrentMeetingInfo: () => ({ isInMeeting: false }) }), false);
  const client = { getCurrentMeetingInfo: () => ({ isInMeeting: true }), getCurrentUser: () => ({ isHold: true }) };
  assert.equal(isMeetingAdmitted(client), false);
  client.getCurrentUser = () => ({ isHold: false });
  assert.equal(isMeetingAdmitted(client), true);
});

test('waits for admission before enabling meeting actions and cancels polling on leave', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previousDocument = globalThis.document;
  globalThis.document = { body: { classList: { remove() {} } }, getElementById: () => ({}) };
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument; });
  let admitted = false;
  const states = [];
  const session = new ZoomSession({ root: { replaceChildren() {} }, status: state => states.push(state) });
  session.client = { getCurrentMeetingInfo: () => ({ isInMeeting: admitted }),
    getAttendeeslist: () => [], getCurrentUser: () => ({ isHold: !admitted }), getPinList: () => [], leaveMeeting: async () => {} };
  session.SDK = { destroyClient() {} };
  session.checkAdmission(0);
  assert.equal(session.connected, false);
  assert.deepEqual(states, ['Waiting for admission']);
  admitted = true;
  t.mock.timers.tick(2000);
  assert.equal(session.connected, true);
  assert.equal(states.at(-1), 'Connected');
  admitted = false;
  session.checkAdmission(0);
  await session.leave();
  t.mock.timers.tick(4000);
  assert.equal(session.connected, false);
});
