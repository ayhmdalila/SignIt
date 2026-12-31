import { meetingParticipants, pinnedIds } from './zoom-participants.js';
import { validPinList, samePins } from './zoom-pins.js';
import { applyFramePins } from './zoom-frame-pins.js';
import { selfMedia, canToggleMic } from './zoom-self-media.js';

const post = (type, value) => parent.postMessage({ channel: 'signit-zoom', type, value }, location.origin);
let sdk, started = false, leaving = false, inMeeting = false, people = [], pins = [];
let changingPins = false, admissionTimer, admissionGeneration = 0;
function stopAdmissionCheck() { clearTimeout(admissionTimer); admissionGeneration++; }
function checkAdmission() {
  stopAdmissionCheck();
  const generation = admissionGeneration;
  if (!sdk || leaving) return;
  let settled = false;
  const finish = async result => {
    if (settled || leaving || generation !== admissionGeneration) return;
    settled = true; clearTimeout(admissionTimer);
    let user;
    try { user = await currentUser(); } catch { /* Wait for the SDK to identify this participant. */ }
    if (leaving || generation !== admissionGeneration) return;
    const person = user?.result?.user || user?.result || user?.user || user;
    if ((result?.result ?? result)?.isInMeeting === true && person?.isHold === false) {
      inMeeting = true; post('status', 'Connected'); refreshParticipants(); refreshPins(); refreshMedia();
    } else {
      inMeeting = false; post('status', 'Waiting for admission');
      admissionTimer = setTimeout(checkAdmission, 2000);
    }
  };
  admissionTimer = setTimeout(() => finish(null), 3000);
  try {
    const result = sdk.getCurrentMeetingInfo({ success: finish, error: () => finish(null) });
    if (result?.then) result.then(value => { if (value) finish(value); }).catch(() => finish(null));
  } catch { finish(null); }
}
function currentUser() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Zoom did not respond.')), 4000);
    const done = fn => value => { clearTimeout(timer); fn(value); };
    try { sdk.getCurrentUser({ success: done(resolve), error: done(reject) }); }
    catch (error) { clearTimeout(timer); reject(error); }
  });
}
async function refreshMedia() {
  if (!inMeeting || !sdk) return;
  try { const user = await currentUser(); if (inMeeting && !leaving) post('media', selfMedia(user)); }
  catch { if (inMeeting && !leaving) post('media', null); }
}
async function setMuted(muted) {
  if (!inMeeting || typeof muted !== 'boolean') return false;
  try {
    const media = selfMedia(await currentUser());
    if (!inMeeting || leaving || !canToggleMic(media)) return false;
    return await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 4000);
      const finish = ok => { clearTimeout(timer); resolve(ok); };
      try { sdk.mute({ userId: media.id, mute: muted, success: () => finish(true), error: () => finish(false) }); }
      catch { finish(false); }
    });
  } catch { return false; }
}
async function setPins(ids) {
  if (!inMeeting || !sdk || changingPins || !validPinList(ids) ||
      ids.some(id => !people.some(person => person.id === id && person.video))) return false;
  changingPins = true;
  try {
    const actual = await applyFramePins(sdk, ids);
    pins = actual; post('pins', pins);
    return samePins(actual, ids);
  } catch { refreshPins(); return false; }
  finally { changingPins = false; }
}
function refreshPins() {
  if (!inMeeting || !sdk) return;
  const publish = result => {
    const list = Array.isArray(result) ? result : result?.pinList || result?.result;
    if (!Array.isArray(list) || !inMeeting) return;
    pins = pinnedIds(list); post('pins', pins);
  };
  try {
    const result = sdk.getPinList({ success: publish });
    if (Array.isArray(result)) publish(result);
    else if (result?.then) result.then(publish).catch(() => {});
  } catch { /* Zoom may not expose pins in this meeting. */ }
}
function refreshParticipants() {
  if (!inMeeting || !sdk) return;
  const publish = result => {
    if (!inMeeting || leaving) return;
    const list = Array.isArray(result) ? result : result?.attendeesList || result?.result?.attendeesList || result?.result;
    if (!Array.isArray(list)) return;
    // Zoom's client view returns the current user at index zero.
    people = meetingParticipants(list, list[0]?.userId);
    post('participants', people);
  };
  try {
    const result = sdk.getAttendeeslist({ success: publish, error: () => { people = []; post('participants', people); } });
    if (Array.isArray(result)) publish(result);
    else if (result?.then) result.then(publish).catch(() => {});
  } catch { people = []; post('participants', people); }
}
window.addEventListener('message', async event => {
  if (event.origin !== location.origin || event.source !== parent || event.data?.channel !== 'signit-zoom') return;
  const { type, options, text, recipient = 0, id, remove, ids, requestId } = event.data;
  try {
    if (type === 'join' && !started) {
      started = true;
      const module = await import('/vendor/zoom/mobile.js'); sdk = module.default;
      if (leaving) return;
      sdk.setZoomJSLib(location.origin + '/vendor/zoom/lib', '/av');
      sdk.preLoadWasm(); sdk.prepareWebSDK();
      sdk.inMeetingServiceListener('onMeetingStatus', data => {
        if (leaving) return;
        if (data.status === 2) checkAdmission();
        if (data.status === 4) { stopAdmissionCheck(); inMeeting = false; post('status', 'Reconnecting'); }
        if (data.status === 3) { stopAdmissionCheck(); inMeeting = false; post('ended'); }
      });
      sdk.inMeetingServiceListener('onUserIsInWaitingRoom', () => { if (!leaving && !inMeeting) checkAdmission(); });
      for (const name of ['onUserJoin', 'onUserLeave', 'onUserUpdate']) sdk.inMeetingServiceListener(name, () => { refreshParticipants(); refreshMedia(); });
      sdk.inMeetingServiceListener('onReceiveChatMsg', data => post('message', data));
      sdk.inMeetingServiceListener('onReceiveTranscriptionMsg', data => post('caption', data));
      sdk.init({ leaveUrl: location.origin + '/meeting-ended.html', patchJsMedia: true, defaultView: 'gallery',
        success: () => { if (!leaving) sdk.join({ signature: options.signature, meetingNumber: options.meetingNumber,
          userName: options.userName, passWord: options.password || '',
          success: () => { if (!leaving && !inMeeting) post('status', 'Waiting for admission'); },
          error: e => post('error', String(e?.reason || e?.errorMessage || 'Zoom could not join. Check the link and passcode.')) }); },
        error: () => post('error', 'Zoom could not initialize in this browser.') });
    } else if (type === 'refresh-pins') refreshPins();
    else if (type === 'refresh-media') refreshMedia();
    else if (type === 'set-muted') { post('mute-result', { requestId, ok: await setMuted(event.data.muted) }); refreshMedia(); }
    else if (type === 'refresh-participants') refreshParticipants();
    else if (type === 'set-pins') post('pin-result', { requestId, ok: await setPins(ids) });
    else if (type === 'pin') {
      if (!inMeeting || !sdk || !people.some(person => person.id === id) || pins.includes(id) !== remove || (!remove && pins.length >= 4)) {
        post('pin-result', { requestId, ok: false }); return;
      }
      sdk.operatePin({ operate: remove ? 'remove' : 'add', userId: id,
        success: () => { refreshPins(); post('pin-result', { requestId, ok: true }); },
        error: () => { refreshPins(); post('pin-result', { requestId, ok: false }); } });
    } else if (type === 'send' && sdk && typeof text === 'string' && text.trim()) {
      if (!inMeeting || (recipient !== 0 && !people.some(person => person.id === recipient))) {
        post('send-error', 'The selected participant is no longer available.'); return;
      }
      sdk.sendChat({ message: text.slice(0, 2000), ...(recipient ? { userId: recipient } : {}), success: () => post('sent'),
        error: () => post('send-error', 'Zoom did not send the message. Check host permissions.') });
    } else if (type === 'leave') {
      leaving = true; stopAdmissionCheck();
      if (sdk && started) sdk.leaveMeeting({ success: () => post('left'), error: () => post('left') });
      else post('left');
    }
  } catch {
    if (type === 'pin' || type === 'set-pins') post('pin-result', { requestId, ok: false });
    else post(type === 'send' ? 'send-error' : 'error', 'Zoom could not complete the request.');
  }
});
if (parent !== window) post('ready');
