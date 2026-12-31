import { initPreferences } from './preferences.js';
import { parseMeeting, meetingName, meetingPassword } from './meeting-utils.js';
import { saveMeeting, loadMeeting, forgetMeeting, exportMeeting, importMeeting } from './meeting-cache.js';
import { IrisSession } from './iris.js';
import { ClipSession } from './clip-session.js';
import { ZoomSession } from './zoom.js';
import { chatText, participantPage } from './zoom-participants.js';
import { samePins } from './zoom-pins.js';
import { JoinPreview } from './join-preview.js';
import { IrisMetrics } from './iris-metrics.js';
import { InlineSpeech } from './inline-speech.js';

const el = id => document.getElementById(id);
const notice = text => { el('notice').textContent = text; };
const globalNotice = text => { el('global-notice').textContent = text; };
const pending = [], seen = new Set();
let meeting = null, saved = null, connected = false, auto = false, speakerReady = false, speaking = false;
let detectionStart = 0, teamStart = 0, lastSaved = false, autoSend = false, autoSending = false;
const irisMetrics = new IrisMetrics();
let joinAttempt = 0, currentJoinValue = '';
let deviceSpeechGeneration = 0, speechSource = null, sending = false;
let galleryPage = 0, galleryPins = null, galleryRefreshPending = false, pinBusy = false, touchStart = null;
const speechQueue = [];
const sendQueue = [];
const inlineSpeech = new InlineSpeech({ state: (text, ready) => {
  el('speech-status').textContent = text; speakerReady = ready; controls();
}, ended: () => {
  speaking = false; speechSource = null; controls();
  if (auto && speechQueue.length) speak(speechQueue.shift()).catch(error => notice(error.message));
} });
let debugInputs = { mockVideo: false, mockTranscript: false, mockSample: 'alphabet', mockError: false };
const prefs = initPreferences({ onChange: (state, reason) => {
  el('debug-options').hidden = !state.debug;
  if (!state.debug && (debugInputs.mockVideo || debugInputs.mockTranscript)) {
    debugInputs = { mockVideo: false, mockTranscript: false, mockSample: 'alphabet', mockError: false }; stopTranslation();
  }
  if (reason !== 'usage' && reason !== 'credits') {
    if (!state.outputs.camera && el('status').textContent !== 'Off') stopTranslation();
    if (!state.outputs.speech && (speaking || auto || speechQueue.length)) stopSpeech();
    showDebugState(); controls();
  }
} });
el('settings').onclick = () => prefs.openSettings();
el('usage').onclick = () => prefs.openUsage();

function flushUsage() {
  const now = Date.now(), delta = {};
  if (detectionStart) { delta.detectionSeconds = (now - detectionStart) / 1000; detectionStart = now; }
  if (teamStart) { delta.teamsSeconds = (now - teamStart) / 1000; teamStart = now; }
  if (Object.keys(delta).length) prefs.record(delta);
}
setInterval(flushUsage, 10000);
function outputEnabled(name) { return prefs.get().outputs[name] !== false; }
function stopSpeech() {
  speechQueue.length = 0; inlineSpeech.stop();
  deviceSpeechGeneration++; globalThis.speechSynthesis?.cancel(); speaking = false; speechSource = null;
  auto = false; el('auto').checked = false;
}
function localVoice() {
  const voices = globalThis.speechSynthesis?.getVoices() || [];
  return voices.find(v => v.localService && v.lang.toLowerCase() === prefs.get().profile.language.toLowerCase()) ||
    voices.find(v => v.localService && /^en(?:-|$)/i.test(v.lang));
}
function meetingSpeechReady() {
  return connected && ((speakerReady && el('shared').checked) || (el('device-speech').checked && !!localVoice()));
}
function refreshVoices() {
  const available = !!localVoice() && !!globalThis.SpeechSynthesisUtterance;
  el('device-speech').disabled = !available;
  if (!available) el('device-speech').checked = false;
  el('device-speech-hint').textContent = available
    ? 'Device audio may be audible nearby. Zoom may suppress it, so other participants might not hear it. This does not inject audio into Zoom.'
    : 'No local English voice is available in this browser.';
  controls();
}
function controls() {
  const hasText = !!el('final').value.trim();
  const speechAvailable = outputEnabled('speech') && (!meeting || connected);
  const recipient = Number(el('recipient').value);
  el('recipient-field').hidden = !meeting;
  el('recipient').disabled = !connected || sending;
  el('speak').textContent = meeting && el('device-speech').checked ? 'Play on device' : 'Speak';
  el('both').textContent = meeting && el('device-speech').checked ? 'Send + play' : 'Both';
  el('speak').disabled = !hasText || !speechAvailable || speaking;
  el('send').disabled = el('both').disabled = !hasText || !connected || sending || !outputEnabled('chat') || !zoom.hasRecipient(recipient);
  el('both').disabled ||= !speechAvailable || speaking;
  el('copy').disabled = !hasText;
  el('next').disabled = !pending.length;
  el('auto').disabled = !meeting || !connected || !outputEnabled('speech') || debugInputs.mockTranscript;
  el('auto-send').disabled = !connected || !outputEnabled('chat') || debugInputs.mockTranscript || !zoom.hasRecipient(recipient);
  el('auto-send-label').hidden = !meeting;
  const audience = el('recipient').selectedOptions[0]?.textContent || 'Everyone';
  el('auto-send-text').textContent = document.body.classList.contains('simplified')
    ? `Auto-send to ${audience}` : `Automatically send final phrases to ${audience}`;
  el('start').disabled = el('status').textContent !== 'Off' || !outputEnabled('camera');
  el('simple-live').disabled = !outputEnabled('camera') && el('status').textContent === 'Off';
  el('simple-live').textContent = el('status').textContent === 'Off' ? 'Start live signing' : 'Pause live signing';
  el('simple-live').setAttribute('aria-pressed', String(el('status').textContent !== 'Off'));
  const clipState = el('status').textContent;
  el('clip-record').disabled = clipState !== 'Off' || !outputEnabled('camera') || debugInputs.mockVideo || debugInputs.mockTranscript;
  el('clip-finish').disabled = clipState !== 'Recording clip';
  el('clip-translate').disabled = clipState !== 'Clip ready' || !el('clip-consent').checked;
  el('clip-cancel').disabled = !['Starting clip', 'Recording clip', 'Clip ready', 'Translating clip'].includes(clipState);
  el('rotate-left').disabled = el('rotate-right').disabled = !el('clip-cancel').disabled;
  if (el('auto').disabled || (auto && !meetingSpeechReady())) { auto = false; el('auto').checked = false; speechQueue.length = 0; }
  if (el('auto-send').disabled) disarmAutoSend();
}
function setIrisState(state) {
  el('status').textContent = state;
  const on = state !== 'Off';
  el('interim').hidden = !on;
  if (state === 'Starting') el('interim').textContent = 'Waiting for signing…';
  if (on && state !== 'Live') el('activity-status').textContent = state;
  el('start').disabled = on; el('pause').disabled = !on;
  if (state === 'Live' && !detectionStart) {
    detectionStart = Date.now(); irisMetrics.begin(); prefs.debug('connected');
    el('activity-status').textContent = 'Ready for signing';
  }
  if (state === 'Network interrupted') {
    el('activity-status').textContent = 'Connection interrupted';
    stopSpeech();
  }
  if (!on) {
    disarmAutoSend();
    flushUsage(); detectionStart = 0;
    const summary = irisMetrics.end();
    if (summary?.unreported) prefs.record({ unreportedSessions: 1, estimatedRecognitionSeconds: summary.elapsedSeconds });
    el('activity-status').textContent = 'Translation is off';
    el('latency-status').hidden = true; el('latency-status').textContent = '';
    el('interim').textContent = 'Translation is off.';
    auto = false; el('auto').checked = false;
  }
  controls();
}
function acceptFinal(text, id) {
  if (!text || typeof id !== 'string' || seen.has(id)) return;
  seen.add(id); if (seen.size > 512) seen.delete(seen.values().next().value);
  el('interim').textContent = 'Waiting for signing…';
  prefs.debug('phrase-received');
  if (autoSend && connected && !debugInputs.mockTranscript) {
    if (sendQueue.length < 20) { sendQueue.push({ text, recipient: Number(el('recipient').value) }); drainAutoSend(); if (!auto) return; }
    else { disarmAutoSend(); notice('Automatic sending paused because the queue is full.'); }
  }
  if (auto && meetingSpeechReady()) {
    if (!speaking) { speak(text).catch(error => notice(error.message)); return; }
    if (speechQueue.length < 20) { speechQueue.push(text); return; }
    auto = false; el('auto').checked = false;
    notice('Automatic speech paused because the queue is full.');
  }
  if (!el('final').value.trim()) { el('final').value = text; notice('Review the final phrase before sending.'); }
  else if (pending.length < 20) { pending.push(text); notice(`${pending.length} more phrase(s) waiting for review.`); }
  else { iris.stop(); notice('Review queued phrases before restarting.'); }
  controls();
}
function disarmAutoSend() { autoSend = false; el('auto-send').checked = false; sendQueue.length = 0; }
async function drainAutoSend() {
  if (autoSending) return;
  autoSending = true;
  let current;
  try {
    while (autoSend && connected && sendQueue.length) {
      const { text, recipient } = sendQueue.shift();
      current = text;
      if (sending || recipient !== Number(el('recipient').value) || !zoom.hasRecipient(recipient)) throw new Error('Chat is busy or the audience changed.');
      sending = true; controls();
      try { await zoom.send(text, recipient); current = null; prefs.record({ messages: 1 }); notice('Automatic chat send confirmed.'); }
      finally { sending = false; }
    }
  } catch (error) {
    const review = [current, ...sendQueue.map(item => item.text)].filter(Boolean);
    disarmAutoSend();
    for (const text of review) {
      if (!el('final').value.trim()) el('final').value = text;
      else if (pending.length < 20) pending.push(text);
    }
    notice('Automatic sending paused. Check Zoom chat before retrying. ' + (error.message || ''));
  }
  finally { autoSending = false; controls(); }
}
const iris = new IrisSession({
  video: el('video'), placeholder: el('placeholder'), rotation: () => prefs.get().rotation,
  state: setIrisState, error: notice, feed: text => {
    el('feed-status').textContent = text; el('feed-status').hidden = !text;
  },
  event: data => {
    const metrics = irisMetrics.observe(data);
    if (metrics.usageDelta) prefs.record({ reportedRecognitionSeconds: metrics.usageDelta });
    if (metrics.status && el('activity-status').textContent !== metrics.status) el('activity-status').textContent = metrics.status;
    if (metrics.latency) {
      el('latency-status').textContent = 'Last timing · ' + metrics.latency;
      el('latency-status').hidden = false;
    }
    const text = typeof data.text === 'string' ? data.text.slice(0, 2000).trim() : '';
    if (data.type === 'slr.transcript.delta' && !seen.has(data.item_id)) el('interim').textContent = text || 'Signing…';
    if (data.type === 'slr.transcript.done') {
      el('interim').textContent = 'Waiting for the next sign…';
      acceptFinal(text, data.item_id);
    }
  }
});
const clip = new ClipSession({ video: el('video'), placeholder: el('placeholder'), rotation: () => prefs.get().rotation,
  state: setIrisState, error: notice, result: (text, reported, duration) => {
    if (typeof reported === 'number' && Number.isFinite(reported) && reported >= 0)
      prefs.record({ reportedRecognitionSeconds: reported });
    else prefs.record({ unreportedSessions: 1, estimatedRecognitionSeconds: duration });
    acceptFinal(text, 'clip-' + crypto.randomUUID());
  },
});
function stopTranslation() {
  iris.stop(); clip.stop(); prefs.debug('session-stop'); stopSpeech(); controls();
}
el('start').onclick = async () => {
  if (!outputEnabled('camera')) { notice('Signing camera is disabled in Debug settings.'); return; }
  if (!debugInputs.mockTranscript && !el('consent').checked) { notice('Agree to camera sharing first.'); return; }
  notice(''); prefs.debug('session-start');
  try { await iris.start(debugInputs); } catch (error) { notice(error.message || 'Translation could not start.'); prefs.debug('error'); }
};
el('pause').onclick = () => { stopTranslation(); notice('Camera and translation paused.'); };
el('clip-consent').onchange = controls;
el('clip-record').onclick = async () => {
  if (!outputEnabled('camera') || debugInputs.mockVideo || debugInputs.mockTranscript) return;
  notice('');
  try { await clip.record(); } catch (error) { notice(error.message || 'Clip recording failed.'); }
};
el('clip-finish').onclick = () => clip.finish();
el('clip-translate').onclick = () => { if (el('clip-consent').checked) clip.translate(); };
el('clip-cancel').onclick = () => { clip.stop(); notice('Clip discarded.'); };
function rotate(delta) {
  const angle = (prefs.get().rotation + delta + 360) % 360;
  prefs.setRotation(angle);
  notice(`Camera rotation ${angle}°.`);
}
el('rotate-left').onclick = () => rotate(-90);
el('rotate-right').onclick = () => rotate(90);

function zoomStatus(label) {
  el('zoom-status').textContent = label;
  renderNetwork();
  connected = label === 'Connected';
  el('zoom-view-controls').hidden = !connected || !zoom.client;
  el('mobile-gallery-hint').hidden = !connected || !!zoom.client;
  if (!connected) el('view-status').textContent = '';
  if (connected) el('join-retry').hidden = true;
  if (connected && meeting && el('remember').checked && !lastSaved) {
    lastSaved = true;
    saveMeeting(meeting).then(() => { saved = { ...meeting }; el('rejoin').hidden = false; })
      .catch(() => notice('Meeting history could not be saved in this browser.'));
  }
  if (!connected) {
    disarmAutoSend();
    renderSelfMedia(null);
    galleryPins = null; galleryPage = 0; galleryRefreshPending = false;
    auto = false; el('auto').checked = false; inlineSpeech.stop();
  }
  controls(); renderGallery();
}
for (const view of ['gallery', 'speaker']) {
  el('show-' + view).onclick = async () => {
    try {
      await zoom.setView(view);
      el('view-status').textContent = view === 'gallery' ? 'Gallery view requested.' : 'Speaker view requested.';
    } catch (error) {
      el('view-status').textContent = error.message || 'Zoom could not change the video view.';
    }
  };
}
function renderNetwork() {
  const offline = navigator.onLine === false;
  el('network-status').hidden = !offline;
}
function chatMessage(data) {
  const message = chatText(data);
  if (!message) return;
  const row = document.createElement('div'); row.className = 'message-row';
  if (message.isPublic) {
    row.textContent = `${message.sender} → Everyone: ${message.text}`;
  } else {
    const reveal = document.createElement('button'); reveal.type = 'button'; reveal.className = 'quiet';
    reveal.textContent = 'Private or unverified message · Reveal'; reveal.setAttribute('aria-expanded', 'false');
    const content = document.createElement('p'); content.hidden = true;
    reveal.onclick = () => {
      const open = content.hidden;
      content.hidden = !open; content.textContent = open ? `${message.sender} → ${message.receiver}: ${message.text}` : '';
      reveal.textContent = open ? 'Hide message' : 'Private or unverified message · Reveal';
      reveal.setAttribute('aria-expanded', String(open));
    };
    row.append(reveal, content);
  }
  el('messages').prepend(row);
  while (el('messages').childElementCount > 100) el('messages').lastElementChild.remove();
}
function renderParticipants(people) {
  const select = el('recipient'), previous = select.value;
  select.replaceChildren(new Option('Everyone', '0'));
  for (const person of people) select.add(new Option(person.name, String(person.id)));
  if (previous !== '0' && !people.some(person => String(person.id) === previous)) {
    const unavailable = new Option('Participant no longer available', previous);
    unavailable.disabled = true; select.add(unavailable);
  }
  select.value = previous || '0';
  updateAudience(); controls(); renderGallery();
  if (galleryPins) {
    galleryPins = galleryPins.filter(id => people.some(person => person.id === id && person.video));
    if (pinBusy) galleryRefreshPending = true;
    else queueMicrotask(() => syncGallery());
  }
}
function updateAudience() {
  const selected = el('recipient').selectedOptions[0];
  el('audience').textContent = `Chat to ${selected?.textContent || 'Everyone'}. Zoom applies host permissions. Shared speech is for the meeting.`;
}
el('recipient').onchange = () => { disarmAutoSend(); updateAudience(); controls(); };
function renderGallery() {
  const focusedId = document.activeElement?.dataset?.personId;
  const pinnedPeople = galleryPins ?? zoom.pins;
  const page = participantPage(zoom.people, pinnedPeople, galleryPage);
  galleryPage = page.index;
  const list = el('participant-list'); list.replaceChildren();
  for (const person of page.people) {
    const row = document.createElement('div'); row.className = 'participant-row';
    const name = document.createElement('span'); name.textContent = person.name + (person.video ? '' : ' · Camera off');
    const pin = document.createElement('button'); pin.type = 'button'; pin.className = 'quiet'; pin.dataset.personId = String(person.id);
    const pinned = pinnedPeople.includes(person.id);
    pin.textContent = pinned ? 'Unpin' : 'Pin'; pin.setAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${person.name}`);
    pin.disabled = !connected || pinBusy;
    pin.onclick = async () => {
      pinBusy = true; el('participants-status').textContent = ''; renderGallery();
      try {
        if (galleryPins) {
          const previous = [...galleryPins];
          galleryPins = pinned ? galleryPins.filter(id => id !== person.id) : [...galleryPins, person.id];
          try { await showGalleryPage(); } catch (error) { galleryPins = previous; throw error; }
        } else await zoom.togglePin(person.id);
      }
      catch (error) { el('participants-status').textContent = error.message || 'Pin failed.'; }
      finally {
        pinBusy = false; renderGallery();
        if (galleryRefreshPending) { galleryRefreshPending = false; queueMicrotask(() => syncGallery()); }
        if (el('participants-details').open && document.activeElement === document.body)
          list.querySelector(`[data-person-id="${person.id}"]`)?.focus({ preventScroll: true });
      }
    };
    row.append(name, pin); list.append(row);
  }
  el('participants-page').textContent = page.people.length ? `Page ${page.index + 1} of ${page.count} · ${pinnedPeople.length} pinned` : 'No camera participants';
  el('participants-prev').disabled = pinBusy || page.index === 0;
  el('participants-next').disabled = pinBusy || page.index + 1 >= page.count;
  el('participants-show').disabled = !connected || pinBusy || !page.people.length ||
    (galleryPins !== null && samePins(zoom.pins, page.people.map(person => person.id)));
  if (focusedId && !pinBusy) list.querySelector(`[data-person-id="${focusedId}"]`)?.focus({ preventScroll: true });
}
async function showGalleryPage() {
  const page = participantPage(zoom.people, galleryPins ?? [], galleryPage);
  galleryPage = page.index;
  await zoom.setGalleryPins(page.people.map(person => person.id));
}
async function syncGallery() {
  if (!connected || galleryPins === null) return;
  if (pinBusy) { galleryRefreshPending = true; return; }
  const page = participantPage(zoom.people, galleryPins, galleryPage);
  if (samePins(zoom.pins, page.people.map(person => person.id))) { renderGallery(); return; }
  pinBusy = true; renderGallery();
  let success = false;
  try { await showGalleryPage(); success = true; }
  catch (error) { el('participants-status').textContent = error.message || 'Gallery page unavailable.'; }
  finally {
    pinBusy = false; renderGallery();
    if (galleryRefreshPending) { galleryRefreshPending = false; if (success) queueMicrotask(() => syncGallery()); }
  }
}
async function moveGallery(delta) {
  if (!connected || pinBusy) return;
  const previousPage = galleryPage, previousPins = galleryPins;
  if (galleryPins === null) galleryPins = zoom.pins.filter(id => zoom.people.some(person => person.id === id && person.video));
  galleryPage += delta; pinBusy = true; el('participants-status').textContent = ''; renderGallery();
  try { await showGalleryPage(); }
  catch (error) { galleryPage = previousPage; galleryPins = previousPins; el('participants-status').textContent = error.message || 'Gallery page unavailable.'; }
  finally {
    pinBusy = false; renderGallery();
    if (galleryRefreshPending) { galleryRefreshPending = false; queueMicrotask(() => syncGallery()); }
  }
}
el('participants-show').onclick = () => moveGallery(0);
el('participants-prev').onclick = () => moveGallery(-1);
el('participants-next').onclick = () => moveGallery(1);
el('participant-list').addEventListener('touchstart', event => {
  const touch = event.changedTouches[0]; touchStart = [touch.clientX, touch.clientY];
}, { passive: true });
el('participant-list').addEventListener('touchend', event => {
  if (!touchStart) return;
  const touch = event.changedTouches[0], dx = touch.clientX - touchStart[0], dy = touch.clientY - touchStart[1];
  touchStart = null;
  if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.5) moveGallery(dx < 0 ? 1 : -1);
}, { passive: true });
el('participants-details').ontoggle = () => {
  if (el('participants-details').open) { zoom.refreshParticipants(); zoom.refreshPins(); renderGallery(); }
};
function captionMessage(data) {
  if (!el('captions-enabled').checked || !data || typeof data !== 'object') return;
  const text = data.text || data.msg || data.message;
  if (typeof text !== 'string' || !text.trim()) return;
  el('captions').hidden = false;
  el('captions').textContent = (typeof data.displayName === 'string' ? data.displayName + ': ' : '') + text.slice(0, 2000);
}
el('captions-enabled').onchange = () => {
  if (!el('captions-enabled').checked) { el('captions').hidden = true; el('captions').textContent = ''; }
};
let selfMediaState = null, changingMic = false;
function renderSelfMedia(media) {
  selfMediaState = media;
  const audio = !media ? 'Audio unknown' : media.audio !== 'computer' ? 'Computer audio off'
    : media.muted === null ? 'Mic state unknown' : media.muted ? 'Mic muted' : 'Mic on';
  const video = media?.video === true ? 'Camera on' : media?.video === false ? 'Camera off' : 'Camera unknown';
  el('self-media-status').textContent = `${audio} · ${video}`;
  el('self-mute').textContent = media?.muted === true ? 'Unmute Zoom mic' : 'Mute Zoom mic';
  el('self-mute').disabled = changingMic || !connected || media?.audio !== 'computer' || typeof media?.muted !== 'boolean';
}
el('self-mute').onclick = async () => {
  if (!connected || changingMic || typeof selfMediaState?.muted !== 'boolean') return;
  const muted = !selfMediaState.muted;
  if (!muted && !confirm('Unmute your Zoom microphone? Nearby audio may be shared.')) return;
  changingMic = true; renderSelfMedia(selfMediaState);
  try { await zoom.setMuted(muted); }
  catch (error) { notice(error.message || 'Zoom could not change your microphone.'); }
  finally { changingMic = false; renderSelfMedia(selfMediaState); }
};
const zoom = new ZoomSession({ root: el('zoom-root'), status: zoomStatus, message: chatMessage, caption: captionMessage, participants: renderParticipants, mediaChanged: renderSelfMedia,
  pinsChanged: renderGallery,
  ended: () => { zoomStatus('Disconnected'); stopTranslation(); notice('The Zoom meeting ended. Leave to join again.'); } });
function showSession(isMeeting) {
  el('home').hidden = true; el('session').hidden = false; el('meeting-card').hidden = !isMeeting;
  el('session-title').textContent = isMeeting ? 'Zoom meeting' : 'Live translation';
  el('session-label').textContent = isMeeting ? 'MEETING WORKSPACE' : 'PRACTICE';
  notice(''); controls(); window.scrollTo(0, 0);
}
let previewJoinValue = '';
const joinPreview = new JoinPreview({
  video: el('preview-video'),
  getMedia: constraints => navigator.mediaDevices.getUserMedia(constraints),
  state: (state, error) => {
    el('preview-video').hidden = state !== 'on';
    el('preview-placeholder').hidden = state === 'on';
    el('preview-placeholder').textContent = state === 'requesting' ? 'Waiting for camera permission…' : 'Private camera preview is off.';
    el('preview-camera').textContent = state === 'on' || state === 'requesting' ? 'Stop preview' : 'Preview camera';
    el('preview-status').textContent = error ? `${error} You can still join without preview.`
      : state === 'on' ? 'Preview is local only. No video is sent.'
      : state === 'requesting' ? 'Allow camera access to preview.' : 'Preview stays on this device. You can join without it.';
  },
});
function prepareJoin(value) {
  const parsed = parseMeeting(value);
  if (!parsed) { globalNotice('Enter a valid Zoom meeting link or 9–11 digit meeting ID.'); return; }
  previewJoinValue = value;
  el('preview-meeting').textContent = `Joining as ${meetingName(el('name').value, prefs.get().profile.name)}.`;
  el('preview-consent').checked = false; el('preview-join').disabled = true;
  joinPreview.stop();
  el('join-preview').showModal(); el('preview-title').focus();
}
el('preview-camera').onclick = () => {
  if (el('preview-camera').textContent === 'Stop preview') joinPreview.stop(); else joinPreview.start();
};
el('preview-consent').onchange = () => { el('preview-join').disabled = !el('preview-consent').checked; };
el('preview-cancel').onclick = () => el('join-preview').close();
el('join-preview').addEventListener('close', () => {
  if (!el('join-preview').open) { joinPreview.stop(); previewJoinValue = ''; }
});
el('preview-join').onclick = () => {
  if (!el('preview-consent').checked || !previewJoinValue) return;
  const value = previewJoinValue;
  joinPreview.stop(); el('join-preview').close(); join(value);
};
async function join(value) {
  const parsed = parseMeeting(value);
  if (!parsed) { globalNotice('Enter a valid Zoom meeting link or 9–11 digit meeting ID.'); return; }
  const manualPassword = el('password').value;
  const password = meetingPassword(parsed.password, manualPassword);
  meeting = { ...parsed, password, name: meetingName(el('name').value, prefs.get().profile.name) };
  const attempt = ++joinAttempt;
  currentJoinValue = value; el('join-retry').hidden = true;
  lastSaved = false; showSession(true);
  try { await zoom.join(meeting); }
  catch (error) {
    if (attempt !== joinAttempt) return;
    await zoom.leave();
    if (attempt !== joinAttempt) return;
    zoomStatus('Join failed'); el('join-retry').hidden = false;
    el('retry-password').value = manualPassword;
    const hint = parsed.password && !manualPassword ? ' If Zoom rejected the link password, enter the plain passcode from the invitation.' : '';
    notice((error.message || 'Zoom could not join. Check the meeting link, passcode and host settings.') + hint);
  }
}
el('join-retry').onsubmit = event => {
  event.preventDefault(); el('password').value = el('retry-password').value; join(currentJoinValue);
};
el('join-form').onsubmit = event => { event.preventDefault(); prepareJoin(el('meeting').value); };
el('meeting').oninput = () => { el('password').value = ''; };
el('rejoin').onclick = () => {
  if (!saved) return;
  el('meeting').value = saved.meetingNumber; el('password').value = saved.password;
  el('name').value = saved.name; el('remember').checked = true; prepareJoin(saved.meetingNumber);
};
el('practice').onclick = () => { meeting = null; showSession(false); };
el('leave').onclick = async () => {
  ++joinAttempt;
  stopTranslation(); auto = false; el('auto').checked = false;
  await zoom.leave(); meeting = null; connected = false;
  el('final').value = ''; pending.length = 0; seen.clear(); el('messages').replaceChildren();
  el('captions-enabled').checked = false; el('captions').hidden = true; el('captions').textContent = '';
  el('recipient').replaceChildren(new Option('Everyone', '0')); updateAudience();
  el('session').hidden = true; el('home').hidden = false; el('shared').checked = false;
  el('device-speech').checked = false;
  el('join-retry').hidden = true; el('retry-password').value = '';
  globalNotice('Returned to home.'); controls();
};
el('simple-view').onclick = () => {
  const simple = document.body.classList.toggle('simplified');
  el('simple-view').setAttribute('aria-pressed', String(simple));
  el('simple-view').textContent = simple ? 'Full view' : 'Simplified view';
  el('auto-speak-text').textContent = simple ? 'Auto-speak' : 'Automatically speak final phrases';
  controls();
};
el('simple-live').onclick = () => {
  if (el('status').textContent !== 'Off') { el('pause').click(); return; }
  if (!el('consent').checked && !debugInputs.mockTranscript) {
    if (!confirm('Send live camera video to Sign-Speak for translation? Provider credits may be used.')) return;
    el('consent').checked = true;
  }
  el('start').click();
};
el('final').oninput = controls;
el('resign').onclick = () => { el('final').value = ''; el('interim').textContent = 'Ready for signing…'; controls(); notice('Phrase cleared. Sign again.'); };
el('type').onclick = () => { el('final').focus(); };
el('next').onclick = () => {
  if (el('final').value.trim() && !confirm('Replace the current phrase with the next one?')) return;
  el('final').value = pending.shift() || ''; controls(); notice(pending.length ? 'More phrases are waiting.' : '');
};
el('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(el('final').value); notice('Copied.'); }
  catch { el('final').focus(); el('final').select(); notice('Select and copy the text manually.'); }
};
async function speak(text) {
  if (!text.trim()) return;
  if (!outputEnabled('speech')) throw new Error('Speech is disabled in Debug settings.');
  if (meeting && !el('device-speech').checked) {
    if (!connected || !speakerReady || !el('shared').checked) throw new Error('Set up meeting speech first.');
    if (speaking) throw new Error('Speech is already playing.');
    speaking = true; speechSource = 'shared'; controls();
    try { await inlineSpeech.speak(text); }
    catch (error) { speaking = false; speechSource = null; auto = false; el('auto').checked = false; controls(); throw error; }
    return;
  }
  if (meeting && !connected) throw new Error('Join the meeting first.');
  if (speaking) throw new Error('Speech is already playing.');
  const synth = globalThis.speechSynthesis;
  const voice = localVoice();
  if (!voice || !globalThis.SpeechSynthesisUtterance) throw new Error('No local English voice is available. Copy the phrase instead.');
  synth.cancel(); const speech = new SpeechSynthesisUtterance(text); speech.voice = voice;
  const generation = ++deviceSpeechGeneration;
  speaking = true; speechSource = 'device'; controls();
  speech.onend = () => {
    if (generation !== deviceSpeechGeneration) return;
    speaking = false; speechSource = null; controls();
    if (auto && speechQueue.length) speak(speechQueue.shift()).catch(error => notice(error.message));
  };
  speech.onerror = () => {
    if (generation !== deviceSpeechGeneration) return;
    speaking = false; speechSource = null; auto = false; el('auto').checked = false; speechQueue.length = 0; controls();
    notice('Device speech failed. Try again.');
  };
  synth.speak(speech);
  notice('Speaking on this device.');
}
async function action(kind) {
  const text = el('final').value.trim(); if (!text || sending) return;
  if (kind !== 'send' && meeting && !meetingSpeechReady()) { el('speech-setup').showModal(); return; }
  let posted = false;
  try {
    if (debugInputs.mockTranscript && meeting && !confirm('This phrase is simulated. Continue with this meeting action?')) return;
    if (kind !== 'speak') {
      if (!outputEnabled('chat')) throw new Error('Chat sending is disabled in Debug settings.');
      if (!connected) throw new Error('Join a meeting first.');
      const recipient = Number(el('recipient').value), audience = el('recipient').selectedOptions[0]?.textContent || 'Everyone';
      if (!zoom.hasRecipient(recipient)) throw new Error('The selected participant has left. Choose a recipient again.');
      if (!confirm(`Send this phrase to ${audience}${kind === 'both' ? ' and speak using the selected audio output' : ''}?`)) return;
      if (kind === 'both' && !meetingSpeechReady()) throw new Error('Set up meeting speech first.');
      sending = true; controls();
      await zoom.send(text, recipient); posted = true; prefs.record({ messages: 1 }); notice(`Sent to ${audience}.`);
    }
    if (kind !== 'send') await speak(text);
  } catch (error) { notice((posted ? 'Chat sent. Do not resend. ' : '') + (error.message || 'Action failed.')); }
  finally { sending = false; controls(); }
}
el('speak').onclick = () => action('speak');
el('send').onclick = () => action('send');
el('both').onclick = () => action('both');
el('speaker').onclick = () => el('speech-setup').showModal();
el('speech-enable').onclick = () => inlineSpeech.enable();
el('speech-close').onclick = () => el('speech-setup').close();
el('shared').onchange = () => {
  if (el('shared').checked) {
    el('device-speech').checked = false; deviceSpeechGeneration++; globalThis.speechSynthesis?.cancel();
    if (speechSource === 'device') { speaking = false; speechSource = null; }
  }
  if (!el('shared').checked) stopSpeech();
  controls();
};
el('device-speech').onchange = () => {
  if (el('device-speech').checked && !confirm('Play speech through this device? Nearby people may hear it and Zoom may suppress it.')) el('device-speech').checked = false;
  if (el('device-speech').checked) {
    el('shared').checked = false; inlineSpeech.stop();
    if (speechSource === 'shared') { speaking = false; speechSource = null; }
  } else {
    deviceSpeechGeneration++; globalThis.speechSynthesis?.cancel();
    if (speechSource === 'device') { speaking = false; speechSource = null; }
    speechQueue.length = 0;
  }
  controls();
};
el('auto').onchange = () => {
  if (el('auto').checked && !meetingSpeechReady()) { el('auto').checked = false; el('speech-setup').showModal(); return; }
  if (el('auto').checked && !confirm('Automatically speak each final phrase using the selected audio output? You can pause at any time.')) el('auto').checked = false;
  auto = el('auto').checked;
  if (!auto) speechQueue.length = 0;
  controls();
};
el('auto-send').onchange = () => {
  const audience = el('recipient').selectedOptions[0]?.textContent || 'Everyone';
  autoSend = el('auto-send').checked && !el('auto-send').disabled &&
    confirm(`Automatically send every final phrase to ${audience} in Zoom without review? Pause at any time.`);
  if (!autoSend) disarmAutoSend();
};
function showDebugState() {
  const disabled = ['camera', 'speech', 'chat'].filter(name => !outputEnabled(name));
  const active = debugInputs.mockVideo || debugInputs.mockTranscript || disabled.length > 0;
  el('debug-banner').hidden = !active;
  el('debug-banner').textContent = active
    ? 'Debug active · ' + [debugInputs.mockVideo && 'practice video', debugInputs.mockTranscript && 'simulated transcription',
      ...disabled.map(name => `${name} disabled`)].filter(Boolean).join(' · ')
    : '';
}
function openDebug() {
  el('mock-video').checked = debugInputs.mockVideo;
  el('mock-transcript').checked = debugInputs.mockTranscript;
  el('mock-sample').value = debugInputs.mockSample;
  el('mock-error').checked = debugInputs.mockError;
  if (!el('debug-dialog').open) el('debug-dialog').showModal();
}
el('debug-options').onclick = openDebug;
el('debug-cancel').onclick = () => el('debug-dialog').close();
el('debug-apply').onclick = () => {
  stopTranslation();
  debugInputs = { mockVideo: el('mock-video').checked, mockTranscript: el('mock-transcript').checked,
    mockSample: el('mock-sample').value, mockError: el('mock-error').checked };
  el('debug-dialog').close(); showDebugState(); controls();
};
el('team-timer').onclick = () => {
  if (teamStart) {
    flushUsage(); teamStart = 0; el('team-timer').textContent = 'Start Teams usage timer';
    globalNotice('Manual Teams usage timer stopped.');
  } else {
    teamStart = Date.now(); el('team-timer').textContent = 'Stop Teams usage timer';
    globalNotice('Manual Teams usage timer running.');
  }
};
el('team-message').onclick = () => { prefs.record({ teamsMessages: 1 }); globalNotice('One Teams message logged manually.'); };
loadMeeting().then(value => { saved = value; el('rejoin').hidden = !value; }).catch(() => {});
el('forget').onclick = async () => {
  try { await forgetMeeting(); saved = null; el('rejoin').hidden = true; globalNotice('Saved meeting removed.'); }
  catch { globalNotice('Could not remove meeting history.'); }
};
el('export').onclick = async () => {
  try {
    const data = await exportMeeting(el('backup-password').value);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'signit-meeting-backup.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); el('backup-password').value = ''; globalNotice('Encrypted backup exported.');
  } catch (error) { globalNotice(error.message || 'Backup failed.'); }
};
el('import').onclick = () => el('backup-file').click();
el('backup-file').onchange = async () => {
  const file = el('backup-file').files[0]; if (!file) return;
  try {
    if (file.size > 8192) throw new Error('Invalid backup.');
    saved = await importMeeting(await file.text(), el('backup-password').value);
    el('rejoin').hidden = false; globalNotice('Meeting restored.');
  } catch { globalNotice('Could not restore the backup. Check its password and file.'); }
  el('backup-password').value = ''; el('backup-file').value = '';
};
window.addEventListener('pagehide', () => {
  joinPreview.stop();
  stopTranslation(); flushUsage(); inlineSpeech.dispose();
  globalThis.speechSynthesis?.cancel();
});
let networkPaused = false;
window.addEventListener('offline', () => {
  renderNetwork();
  if (!el('session').hidden && (meeting || (!debugInputs.mockTranscript && el('status').textContent !== 'Off'))) {
    networkPaused = true; stopTranslation();
    notice('Device reports offline. Translation and speech are paused. Check your connection.');
  }
});
window.addEventListener('online', () => {
  renderNetwork();
  if (networkPaused && !el('session').hidden) notice('Device reports online. Check the meeting and restart translation when ready.');
  networkPaused = false;
});
renderNetwork();
el('debug-options').hidden = !prefs.get().debug;
if (prefs.get().debug) openDebug();
showDebugState(); controls(); renderGallery();
globalThis.speechSynthesis?.addEventListener('voiceschanged', refreshVoices);
refreshVoices();
