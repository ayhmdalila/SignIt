import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMeeting, meetingName, meetingPassword } from './public/meeting-utils.js';

test('recognizes Zoom links and IDs, retaining the embedded password', () => {
  assert.deepEqual(parseMeeting('https://us02web.zoom.us/j/12345678901?pwd=Ab%2Bcd'),
    { meetingNumber: '12345678901', password: 'Ab+cd' });
  assert.deepEqual(parseMeeting('123 456 7890'), { meetingNumber: '1234567890', password: '' });
  assert.deepEqual(parseMeeting('https://zoom.us/wc/join/1234567890'), { meetingNumber: '1234567890', password: '' });
  assert.deepEqual(parseMeeting('123\t456-7890'), { meetingNumber: '1234567890', password: '' });
});
test('rejects deceptive links and invalid identifiers', () => {
  for (const input of ['https://zoom.us.evil.test/j/1234567890', 'http://zoom.us/j/1234567890',
    'https://user@zoom.us/j/1234567890', '12345', 'https://zoom.us:8443/j/1234567890',
    'https://zoom.us/j/1234567890?pwd=one&pwd=two', 'https://zoom.us/j/1234567890?pwd=' + 'x'.repeat(513)])
    assert.equal(parseMeeting(input), null);
});
test('names are optional and bounded', () => {
  assert.equal(meetingName(' ', 'Pat'), 'Pat');
  assert.equal(meetingName('', ''), 'Guest');
  assert.equal(meetingName('x'.repeat(90)).length, 60);
});
test('opaque invitation passwords reach Zoom unless a passcode is entered', () => {
  const parsed = parseMeeting('https://zoom.us/j/1234567890?pwd=A+B%2F%3D');
  assert.equal(parsed.password, 'A+B/=');
  assert.equal(meetingPassword(parsed.password), 'A+B/=');
  assert.equal(meetingPassword(parsed.password, 'manual'), 'manual');
  assert.equal(meetingPassword('', ''), '');
  assert.equal(parseMeeting('https://zoom.us/j/1234567890?pwd=%ZZ'), null);
});
