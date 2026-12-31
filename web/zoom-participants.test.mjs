import test from 'node:test';
import assert from 'node:assert/strict';

test('reads Zoom client-view chat without exposing private or unknown audiences', () => {
  const event = { sender: 'Participant', senderId: 7, receiver: 'Everyone', receiverId: '',
    type: 'text', content: { text: 'Hello', chatType: 'groupchat' } };
  assert.deepEqual(chatText(event), { sender: 'Participant', receiver: 'Everyone', text: 'Hello', isPublic: true });
  assert.equal(chatText({ ...event, receiver: 'Pat', receiverId: '23', content: { text: 'Private', chatType: 'privatemessage' } }).isPublic, false);
  assert.equal(chatText({ ...event, content: { text: 'Unknown' } }).isPublic, false);
  assert.equal(chatText({ ...event, isChatToAll: false }).isPublic, false);
});
import { meetingParticipants, chatText, pinnedIds, participantPage } from './public/zoom-participants.js';
import { ZoomSession } from './public/zoom.js';

test('keeps unique current participants and excludes the local user', () => {
  assert.deepEqual(meetingParticipants([
    { userId: 1, userName: 'Me' }, { userId: 2, userName: ' Pat ', video: true, muted: true },
    { userId: 2, userName: 'Duplicate' }, { userId: 3, displayName: 'Lee', bVideoOn: true },
    { userId: -1, userName: 'Invalid' }, { userId: 4, userName: '' },
  ], 1), [
    { id: 2, name: 'Pat', video: true, muted: true },
    { id: 3, name: 'Lee', video: true, muted: false },
  ]);
  assert.deepEqual(meetingParticipants(null), []);
});

test('renders plain and segmented chat without treating content as markup', () => {
  assert.deepEqual(chatText({ message: ['Hello', '<b>there</b>'], sender: { name: 'Pat' }, receiver: { name: 'Everyone' } }),
    { text: 'Hello\n<b>there</b>', sender: 'Pat', receiver: 'Everyone', isPublic: false });
  assert.deepEqual(chatText({ content: 'Hi', senderDisplayName: 'Lee', receiverDisplayName: 'Pat' }),
    { text: 'Hi', sender: 'Lee', receiver: 'Pat', isPublic: false });
  assert.equal(chatText({ message: 'Public', isChatToAll: true }).isPublic, true);
  assert.equal(chatText({ message: 'Private', receiver: { name: 'Everyone', userId: 7 } }).isPublic, false);
  assert.equal(chatText({ message: 'Private', isChatToAll: false, receiver: { name: 'Everyone', userId: 0 } }).isPublic, false);
  assert.equal(chatText({ message: [] }), null);
});

test('never converts a departed private recipient into an Everyone message', async () => {
  let sent;
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([{ id: 2, name: 'Pat' }]);
  session.client = { sendChat: async (text, id) => { sent = { text, id }; return { message: text }; } };
  await session.send('Hello', 2);
  assert.deepEqual(sent, { text: 'Hello', id: 2 });
  session.updateParticipants([]); sent = null;
  await assert.rejects(session.send('Hello', 2), /left/);
  assert.equal(sent, null);
  await session.send('Public', 0);
  assert.deepEqual(sent, { text: 'Public', id: undefined });
});

test('pages at most four cameras while keeping pins visible', () => {
  const people = [1, 2, 3, 4, 5, 6].map(id => ({ id, video: id !== 6 }));
  assert.deepEqual(pinnedIds([1, 1, -2, 2, '3', 3, 4, 5]), [1, 2, 3, 4]);
  assert.deepEqual(participantPage(people, [2], 0).people.map(p => p.id), [2, 1, 3, 4]);
  assert.deepEqual(participantPage(people, [2], 99).people.map(p => p.id), [2, 5]);
  assert.equal(participantPage(people, [1, 2, 3, 6], 1).count, 1);
});

test('unpin restores the other SDK pins and respects participant limits', async () => {
  const session = new ZoomSession({});
  session.connected = true;
  session.updateParticipants([1, 2, 3, 4, 5].map(id => ({ id, video: true })));
  let pins = [1, 2];
  session.client = { getPinList: () => pins, removeAllPins: async () => { pins = []; return 'SUCCESS'; },
    addPin: async id => { pins.push(id); return 'SUCCESS'; } };
  session.refreshPins(); await session.togglePin(1);
  assert.deepEqual(session.pins, [2]);
  await session.togglePin(3); await session.togglePin(4); await session.togglePin(5);
  await assert.rejects(session.togglePin(1), /Unpin/);
});

test('switches desktop Zoom video views through the SDK and surfaces failures', async () => {
  const session = new ZoomSession({});
  await assert.rejects(session.setView('gallery'), /View menu/);
  const views = [];
  session.connected = true;
  session.client = { setViewType: async view => { views.push(view); return ''; } };
  await session.setView('gallery');
  await session.setView('speaker');
  await assert.rejects(session.setView('invalid'), /Unsupported/);
  assert.deepEqual(views, ['gallery', 'speaker']);
  session.client.setViewType = async () => new Error('View unavailable');
  await assert.rejects(session.setView('gallery'), /View unavailable/);
  session.client = null;
  await assert.rejects(session.setView('gallery'), /View menu/);
});
