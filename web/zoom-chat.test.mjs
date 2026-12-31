import test from 'node:test';
import assert from 'node:assert/strict';
import { ZoomSession, matchesChatEcho } from './public/zoom.js';

function connected(sendChat) {
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([{ id: 17, name: 'Participant' }]);
  session.client = { sendChat };
  return session;
}

test('sends public and private messages with the SDK audience convention', async () => {
  const calls = [];
  const session = connected(async (...args) => { calls.push(args); return { message: args[0] }; });
  await session.send('Public');
  await session.send('Private', 17);
  assert.deepEqual(calls, [['Public'], ['Private', 17]]);
});

test('surfaces Zoom chat permission and audience errors without exposing message content', async () => {
  for (const [code, expected] of [[7001, /audience \(7001\)/], [7002, /permission \(7002\)/], [7003, /permission \(7003\)/]]) {
    const session = connected(async () => { throw { errorCode: code, reason: 'sensitive detail' }; });
    await assert.rejects(session.send('private phrase'), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /sensitive detail|private phrase/);
      return true;
    });
  }
});

test('treats missing confirmation as uncertain and never retries automatically', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const session = connected(async () => { calls++; return undefined; });
  const result = assert.rejects(session.send('Hello'), /Check meeting chat before sending again/);
  await Promise.resolve();
  t.mock.timers.tick(12000);
  await result;
  assert.equal(calls, 1);
});

test('only an exact echo from the signer to the selected audience confirms delivery', async () => {
  const pending = { selfId: 5, recipient: 17, text: 'Hello' };
  const message = { sender: { userId: 5 }, receiver: { userId: 17 }, message: 'Hello' };
  assert.equal(matchesChatEcho(message, pending), true);
  assert.equal(matchesChatEcho({ ...message, sender: { userId: 6 } }, pending), false);
  assert.equal(matchesChatEcho({ ...message, receiver: { userId: 0 } }, pending), false);
  assert.equal(matchesChatEcho({ ...message, message: 'Other' }, pending), false);
  assert.equal(matchesChatEcho(message, { ...pending, selfId: undefined }), false);
  const session = connected(() => undefined);
  session.client.getCurrentUser = () => ({ userId: 5 });
  const result = session.send('Hello', 17);
  if (matchesChatEcho(message, session.pendingDesktopSend)) session.pendingDesktopSend.confirm();
  await result;
  assert.equal(session.pendingDesktopSend, null);
});

test('times out a stalled SDK send without retrying', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const session = connected(() => { calls++; return new Promise(() => {}); });
  const result = assert.rejects(session.send('Hello'), /Check meeting chat before sending again/);
  t.mock.timers.tick(12000);
  await result;
  assert.equal(calls, 1);
});
