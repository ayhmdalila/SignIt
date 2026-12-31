import { meetingParticipants, pinnedIds } from './zoom-participants.js';
import { validPinList, samePins, replacePins } from './zoom-pins.js';
import { selfMedia, canToggleMic } from './zoom-self-media.js';

function failure(result) {
  if (result instanceof Error) return result.message;
  if (typeof result === 'object' && result) {
    const detail = result.reason || result.type || result.message || 'Zoom rejected the request.';
    const code = result.errorCode ?? result.code;
    return String(detail) + (typeof code === 'number' ? ' (' + code + ')' : '');
  }
  return '';
}
function check(result, stage = '') {
  const error = failure(result);
  if (error) throw new Error((stage ? stage + ': ' : '') + error);
}
async function zoomStep(stage, operation) {
  try { check(await operation()); }
  catch (error) { throw new Error(stage + ': ' + (error?.message || failure(error) || 'Zoom rejected the request.')); }
}
function chatFailure(error) {
  const code = error?.errorCode ?? error?.code;
  // Zoom can reject with a plain object rather than an Error.
  if (code === 7002 || code === 7003)
    return new Error('Zoom denied chat permission (' + code + '). Ask the host to check chat settings.');
  if (code === 7001)
    return new Error('Zoom could not identify the chat audience (7001). Choose the audience again.');
  const detail = [error?.type, error?.reason, error?.message].filter(Boolean).join(' ');
  const cases = [
    ['permission', /privilege|permission|not allowed|disabled|host|restricted/i],
    ['meeting-state', /meeting.state|not in (the )?meeting|not connected|disconnected|closed/i],
    ['parameters', /invalid.param|invalid argument|invalid user/i],
    ['timeout', /timeout|timed out/i], ['network', /network|connection|fetch/i],
    ['internal', /internal|unexpected/i],
  ];
  const reason = cases.find(([, pattern]) => pattern.test(detail))?.[0] || 'sdk';
  const type = typeof error?.type === 'string' && /^[A-Z_]{2,60}$/.test(error.type) ? error.type : '';
  const number = Number.isSafeInteger(code) && code >= 0 && code <= 99999 ? String(code) : '';
  const diagnostic = [type, number].filter(Boolean).join(' ');
  return new Error('Zoom chat failed (' + reason + ').' + (diagnostic ? ' [Zoom ' + diagnostic + ']' : '') +
    ' Check host permissions and connection.');
}
// Only an echo from this participant to the requested audience can confirm a send.
export function matchesChatEcho(message, pending) {
  return Number.isSafeInteger(pending?.selfId) && pending.selfId > 0 &&
    message?.sender?.userId === pending.selfId &&
    message?.receiver?.userId === pending.recipient &&
    (message.message === pending.text || (Array.isArray(message.message) &&
      message.message.length === 1 && message.message[0] === pending.text));
}
export function isMeetingAdmitted(client) {
  try { return client?.getCurrentMeetingInfo()?.isInMeeting === true && client.getCurrentUser()?.isHold === false; }
  catch { return false; }
}
export class ZoomSession {
  constructor({ root, status, message, caption, ended, participants = () => {}, pinsChanged = () => {}, mediaChanged = () => {} }) {
    Object.assign(this, { root, status, message, caption, ended, participants, pinsChanged, mediaChanged });
    this.connected = false; this.generation = 0; this.people = []; this.pins = [];
  }
  updateParticipants(people) {
    this.people = people; this.participants(people);
  }
  updateMedia(value) { this.media = selfMedia(value); this.mediaChanged(this.media); }
  refreshMedia() {
    if (!this.connected) return;
    if (this.client) {
      try { this.updateMedia(this.client.getCurrentUser()); } catch { this.updateMedia(null); }
    } else this.frame?.contentWindow?.postMessage({ channel: 'signit-zoom', type: 'refresh-media' }, location.origin);
  }
  async setMuted(muted) {
    if (!this.connected || !canToggleMic(this.media) || typeof muted !== 'boolean') throw new Error('Connect Zoom computer audio first.');
    if (this.client) {
      await zoomStep('Zoom microphone', () => this.client.mute(muted, this.media.id));
      this.refreshMedia(); return;
    }
    if (!this.frame || this.pendingMute) throw new Error('Zoom microphone is unavailable.');
    await new Promise((resolve, reject) => {
      const requestId = this.muteRequestId = (this.muteRequestId || 0) + 1;
      const timer = setTimeout(() => { this.pendingMute = null; reject(new Error('Zoom did not confirm the microphone change.')); }, 12000);
      this.pendingMute = { requestId, resolve: () => { clearTimeout(timer); resolve(); }, reject: () => { clearTimeout(timer); reject(new Error('Zoom denied the microphone change.')); } };
      this.frame.contentWindow.postMessage({ channel: 'signit-zoom', type: 'set-muted', muted, requestId }, location.origin);
    });
    this.refreshMedia();
  }
  refreshParticipants() {
    if (!this.connected) return;
    if (!this.client) { this.frame?.contentWindow?.postMessage({ channel: 'signit-zoom', type: 'refresh-participants' }, location.origin); return; }
    try { this.updateParticipants(meetingParticipants(this.client.getAttendeeslist(), this.client.getCurrentUser()?.userId)); }
    catch { this.updateParticipants([]); }
  }
  updatePins(value) { this.pins = pinnedIds(value); this.pinsChanged(this.pins); }
  refreshPins() {
    if (!this.connected) return;
    if (this.client) {
      try { this.updatePins(this.client.getPinList()); } catch { this.updatePins([]); }
    } else this.frame?.contentWindow?.postMessage({ channel: 'signit-zoom', type: 'refresh-pins' }, location.origin);
  }
  checkAdmission(id) {
    clearTimeout(this.admissionTimer);
    if (id !== this.generation || !this.client) return;
    if (!isMeetingAdmitted(this.client)) {
      this.connected = false; this.status('Waiting for admission');
      this.admissionTimer = setTimeout(() => this.checkAdmission(id), 2000);
      return;
    }
    this.connected = true; this.status('Connected');
    this.refreshParticipants(); this.refreshPins(); this.refreshMedia();
  }
  async join(meeting) {
    const id = ++this.generation;
    this.status('Connecting');
    const response = await fetch('/api/zoom-signature', { method: 'POST', credentials: 'omit',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meetingNumber: meeting.meetingNumber }) });
    const data = await response.json();
    if (!response.ok || !data.signature) throw new Error(data.error || 'Zoom authentication failed.');
    if (id !== this.generation) return;
    const options = { signature: data.signature, meetingNumber: meeting.meetingNumber,
      password: meeting.password, userName: meeting.name };
    const mobile = matchMedia('(max-width: 700px)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform));
    if (mobile) return this.joinClient(options, id);
    window.__ZOOM_MEETINGSDK_UI_STATIC_BASE__ = location.origin + '/vendor/zoom/ui/';
    let SDK;
    try { ({ default: SDK } = await import('/vendor/zoom/client.js')); }
    catch (error) { throw new Error('Zoom SDK loading: ' + (error.message || 'Failed to load.')); }
    if (id !== this.generation) return;
    this.SDK = SDK;
    let client;
    try { client = this.client = SDK.createClient(); }
    catch (error) { throw new Error('Zoom client creation: ' + (error.message || 'Failed.')); }
    await zoomStep('Zoom initialization', () => client.init({ zoomAppRoot: this.root, language: 'en-US', patchJsMedia: true,
      assetPath: location.origin + '/vendor/zoom/lib/av', maximumVideosInGalleryView: 4,
      customize: { video: { defaultViewType: 'gallery' } }, leaveOnPageUnload: true }));
    if (id !== this.generation) return;
    try { client.on('connection-change', payload => {
      if (id !== this.generation) return;
      const state = String(payload?.state || '');
      if (/reconnect/i.test(state)) {
        clearTimeout(this.admissionTimer); this.connected = false;
        this.status(/on hold|waiting/i.test(String(payload?.reason || '')) ? 'Waiting for admission' : 'Reconnecting');
      }
      if (/^connected$/i.test(state)) this.checkAdmission(id);
      if (/^closed$/i.test(state)) { clearTimeout(this.admissionTimer); this.connected = false; this.updateParticipants([]); this.status('Disconnected'); this.ended(); }
    });
    for (const event of ['user-added', 'user-removed', 'user-updated']) client.on(event, () => {
      if (id === this.generation) { this.refreshParticipants(); this.refreshMedia(); }
    });
    client.on('chat-on-message', data => {
      if (id !== this.generation) return;
      if (matchesChatEcho(data, this.pendingDesktopSend)) this.pendingDesktopSend.confirm();
      this.message(data);
    });
    client.on('caption-message', data => this.caption(data));
    } catch (error) { throw new Error('Zoom event registration: ' + (error.message || 'Failed.')); }
    await zoomStep('Zoom join', () => client.join(options));
    if (id !== this.generation) return;
    if (!this.connected) this.status('Waiting for admission');
  }
  joinClient(options, id) {
    return new Promise((resolve, reject) => {
      this.pendingJoin = { resolve, reject };
      document.body.classList.add('zoom-client');
      const frame = this.frame = document.createElement('iframe');
      frame.title = 'Zoom meeting';
      frame.allow = 'camera; microphone; autoplay; display-capture; fullscreen';
      frame.src = '/zoom-frame.html';
      const onMessage = this.frameHandler = event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow || id !== this.generation) return;
        const data = event.data;
        if (!data || data.channel !== 'signit-zoom') return;
        if (data.type === 'ready') frame.contentWindow.postMessage({ channel: 'signit-zoom', type: 'join', options }, location.origin);
        else if (data.type === 'status') {
          this.connected = data.value === 'Connected'; this.status(data.value);
          if (this.connected) { this.pendingJoin = null; this.refreshPins(); this.refreshMedia(); resolve(); }
        }
        else if (data.type === 'message') this.message(data.value);
        else if (data.type === 'media') this.updateMedia(data.value);
        else if (data.type === 'mute-result') {
          const pending = this.pendingMute;
          if (pending && data.value?.requestId === pending.requestId) {
            this.pendingMute = null; data.value.ok === true ? pending.resolve() : pending.reject();
          }
        }
        else if (data.type === 'participants' && Array.isArray(data.value)) this.updateParticipants(data.value);
        else if (data.type === 'pins') this.updatePins(data.value);
        else if (data.type === 'pin-result') {
          const pending = this.pendingPin;
          if (pending && data.value?.requestId === pending.id) {
            this.pendingPin = null;
            data.value.ok === true ? pending.resolve() : pending.reject(new Error('Zoom did not change the pin. Check meeting permissions.'));
          }
        }
        else if (data.type === 'caption') this.caption(data.value);
        else if (data.type === 'error') { this.pendingJoin = null; reject(new Error(data.value || 'Zoom failed.')); }
        else if (data.type === 'ended') {
          this.connected = false;
          this.pendingJoin?.reject(new Error('The meeting ended before joining.')); this.pendingJoin = null;
          this.ended();
        }
        else if (data.type === 'sent' || data.type === 'send-error') {
          const pending = this.pendingSend; this.pendingSend = null;
          if (pending) data.type === 'sent' ? pending.resolve() : pending.reject(new Error(data.value || 'Chat unavailable.'));
        }
      };
      window.addEventListener('message', onMessage);
      this.root.replaceChildren(frame);
    });
  }
  hasRecipient(id) { return id === 0 || this.people.some(person => person.id === id); }
  async setView(view) {
    if (!this.connected || !this.client) throw new Error('Use Zoom’s View menu on mobile.');
    if (view !== 'gallery' && view !== 'speaker') throw new Error('Unsupported Zoom view.');
    check(await this.client.setViewType(view));
  }
  async setGalleryPins(ids) {
    if (!this.connected || !validPinList(ids) || ids.some(id => !this.people.some(person => person.id === id && person.video)))
      throw new Error('A camera participant is no longer available.');
    if (samePins(this.pins, ids)) return;
    if (this.client) {
      const client = this.client, generation = this.generation;
      const current = () => { if (this.client !== client || this.generation !== generation) throw new Error('Meeting closed.'); };
      const previous = [...this.pins]; let added = [];
      try {
        check(await client.setViewType('gallery')); current();
        await replacePins(previous, ids, async () => { current(); check(await client.removeAllPins()); added = []; }, async id => {
          current(); check(await client.addPin(id)); current(); added.push(id);
          if (!samePins(pinnedIds(client.getPinList()), added)) throw new Error('Zoom replaced a pin.');
        });
      } finally { if (this.client === client && this.generation === generation) this.refreshPins(); }
      if (!samePins(this.pins, ids)) throw new Error('Zoom did not confirm this gallery page. Check host pin permissions.');
      return;
    }
    if (!this.frame || this.pendingPin) throw new Error('Pin controls are busy.');
    return new Promise((resolve, reject) => {
      const requestId = this.pinRequest = (this.pinRequest || 0) + 1;
      const timer = setTimeout(() => { this.pendingPin = null; reject(new Error('Zoom did not confirm the gallery page.')); }, 45000);
      this.pendingPin = { id: requestId, resolve: () => { clearTimeout(timer); this.updatePins(ids); resolve(); },
        reject: error => { clearTimeout(timer); reject(error); } };
      this.frame.contentWindow.postMessage({ channel: 'signit-zoom', type: 'set-pins', ids, requestId }, location.origin);
    });
  }
  async togglePin(id) {
    if (!this.connected || !this.people.some(person => person.id === id)) throw new Error('Participant is unavailable.');
    const remove = this.pins.includes(id);
    const previous = [...this.pins];
    if (!remove && this.pins.length >= 4) throw new Error('Unpin a participant first.');
    if (this.client) {
      try {
        if (remove) {
          const remaining = this.pins.filter(pin => pin !== id);
          check(await this.client.removeAllPins());
          for (const pin of remaining) check(await this.client.addPin(pin));
        } else check(await this.client.addPin(id));
      } finally { this.refreshPins(); }
      if (this.pins.includes(id) === remove) throw new Error('Zoom did not change the pin. Check meeting permissions.');
      if (!remove && previous.some(pin => !this.pins.includes(pin)))
        throw new Error('Zoom replaced an earlier pin. Multiple pins may require host permission.');
      return;
    }
    if (!this.frame || this.pendingPin) throw new Error('Pin controls are busy.');
    return new Promise((resolve, reject) => {
      const requestId = this.pinRequest = (this.pinRequest || 0) + 1;
      const timer = setTimeout(() => { this.pendingPin = null; reject(new Error('Zoom did not confirm the pin.')); }, 15000);
      this.pendingPin = { id: requestId, resolve: () => { clearTimeout(timer); resolve(); }, reject: error => { clearTimeout(timer); reject(error); } };
      this.frame.contentWindow.postMessage({ channel: 'signit-zoom', type: 'pin', id, remove, requestId }, location.origin);
    });
  }
  async send(text, recipient = 0) {
    if (!this.connected) throw new Error('Join the meeting first.');
    if (!this.hasRecipient(recipient)) throw new Error('The selected participant has left. Choose a recipient again.');
    if (this.client) {
      if (this.pendingDesktopSend) throw new Error('A message is already being sent.');
      let selfId;
      try { selfId = this.client.getCurrentUser()?.userId; } catch { /* Echo confirmation unavailable. */ }
      let confirm, cancel, timer;
      const echo = new Promise((resolve, reject) => { confirm = () => resolve(); cancel = reject; });
      this.pendingDesktopSend = { text, recipient, selfId, confirm, cancel };
      try {
        const sdk = Promise.resolve().then(() => recipient ? this.client.sendChat(text, recipient) : this.client.sendChat(text))
          .then(result => {
            if (result instanceof Error || result?.errorCode || result?.type) throw result;
            // Some SDK paths return no value. Wait for a matching own-message event in that case.
            return result?.message ? undefined : new Promise(() => {});
          });
        await Promise.race([sdk, echo, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('SIGNIT_CHAT_TIMEOUT')), 12000);
        })]);
      } catch (error) {
        if (error?.message === 'SIGNIT_CHAT_TIMEOUT')
          throw new Error('Zoom did not confirm delivery. Check meeting chat before sending again.');
        throw chatFailure(error);
      } finally {
        clearTimeout(timer); this.pendingDesktopSend = null;
      }
      return;
    }
    if (!this.frame) throw new Error('Zoom is unavailable.');
    if (this.pendingSend) throw new Error('A message is already being sent.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pendingSend = null; reject(new Error('Zoom did not confirm delivery. Check meeting chat before sending again.')); }, 15000);
      this.pendingSend = { resolve: () => { clearTimeout(timer); resolve(); }, reject: error => { clearTimeout(timer); reject(error); } };
      this.frame.contentWindow.postMessage({ channel: 'signit-zoom', type: 'send', text, recipient }, location.origin);
    });
  }
  async leave() {
    this.generation++; this.connected = false; clearTimeout(this.admissionTimer);
    this.pendingJoin?.reject(new Error('Meeting closed.')); this.pendingJoin = null;
    this.pendingDesktopSend?.cancel(new Error('Meeting closed.'));
    const frame = this.frame;
    if (frame) {
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); window.removeEventListener('message', onLeft); resolve(); };
        const onLeft = event => {
          if (event.origin === location.origin && event.source === frame.contentWindow &&
              event.data?.channel === 'signit-zoom' && event.data.type === 'left') finish();
        };
        const timer = setTimeout(finish, 1500);
        window.addEventListener('message', onLeft);
        frame.contentWindow?.postMessage({ channel: 'signit-zoom', type: 'leave' }, location.origin);
      });
    }
    if (this.frameHandler) window.removeEventListener('message', this.frameHandler);
    this.pendingSend?.reject(new Error('Meeting closed.')); this.pendingSend = null;
    this.pendingPin?.reject(new Error('Meeting closed.')); this.pendingPin = null;
    this.pendingMute?.reject(); this.pendingMute = null;
    if (this.client) {
      try { await this.client.leaveMeeting(); } catch { /* Already left. */ }
      try { this.SDK.destroyClient(); } catch { /* Already destroyed. */ }
    }
    this.client = null; this.frame = null; this.root.replaceChildren();
    this.updateParticipants([]); this.updatePins([]); this.updateMedia(null);
    document.body.classList.remove('zoom-client');
    this.status('Off');
  }
}
