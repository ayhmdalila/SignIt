// Sign-Speak reads audio first and video second. No microphone is acquired or sent.
export function attachSigningTracks(pc, stream) {
  pc.addTransceiver('audio');
  for (const track of stream.getVideoTracks()) {
    pc.addTrack(track, stream);
  }
}

// RTP counters distinguish an open connection from one sending camera frames.
export function outboundVideoCounters(stats) {
  let frames = 0, bytes = 0, found = false;
  stats.forEach(report => {
    if (report.type !== 'outbound-rtp' || (report.kind || report.mediaType) !== 'video') return;
    if (!Number.isFinite(report.framesSent) && !Number.isFinite(report.framesEncoded)) return;
    found = true;
    frames += report.framesSent ?? report.framesEncoded ?? 0;
    bytes += report.bytesSent ?? 0;
  });
  return found ? { frames, bytes } : null;
}

export function providerErrorMessage(code) {
  const messages = {
    insufficient_credits: 'Sign-Speak credits have run out. Check the provider account before restarting.',
    quota_exceeded: 'Sign-Speak quota or key budget has been reached. Check the provider account.',
    account_suspended: 'The Sign-Speak account is suspended. Check the provider account.',
    waiting_timeout: 'IRIS could not obtain a session slot. Try again later.',
    session_expired: 'The IRIS session expired. Start translation again.',
    internal_error: 'IRIS encountered a service error. Start translation again.',
  };
  return Object.hasOwn(messages, code) ? messages[code] : 'IRIS could not continue. Start translation again.';
}
export function iceFragment(candidates, pc) {
  const grouped = new Map(); let done = false;
  for (const candidate of candidates) {
    if (!candidate?.candidate) { done = true; continue; }
    const mid = candidate.sdpMid ?? String(candidate.sdpMLineIndex);
    if (!/^\d+$/.test(mid) || /[\r\n]/.test(candidate.candidate)) continue;
    if (!grouped.has(mid)) grouped.set(mid, []);
    grouped.get(mid).push('a=' + candidate.candidate);
  }
  const lines = [];
  for (const [mid, values] of grouped) {
    const kind = pc.getTransceivers().find(t => t.mid === mid)?.receiver?.track?.kind === 'video' ? 'video' : 'audio';
    lines.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, 'a=mid:' + mid, ...values);
  }
  if (done) lines.push('a=end-of-candidates');
  return lines.length ? lines.join('\r\n') + '\r\n' : '';
}

// Camera frames are transformed without cropping before being sent to IRIS.
export class IrisSession {
  constructor({ event, state, error, video, placeholder, rotation, feed = () => {} }) {
    Object.assign(this, { event, state, error, video, placeholder, rotation, feed });
    this.generation = 0;
  }
  async request(path, signal, body, token) {
    const headers = token ? { 'X-Session-Token': token, 'Content-Type': 'application/sdp' } : {};
    const response = await fetch(path, { method: 'POST', headers, body, signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Service error (${response.status}).`);
    }
    return token ? { sdp: await response.text(), callId: response.headers.get('X-Call-Id') } : response.json();
  }
  stop() {
    this.generation++;
    this.controller?.abort(); this.controller = null;
    clearInterval(this.drawTimer);
    clearTimeout(this.mockTimer);
    clearTimeout(this.endTimer);
    clearTimeout(this.iceTimer);
    clearTimeout(this.networkTimer);
    clearTimeout(this.reconnectTimer);
    clearInterval(this.feedTimer);
    this.feed('');
    this.channel?.close(); this.channel = null;
    this.peer?.close(); this.peer = null;
    this.output?.getTracks().forEach(t => t.stop()); this.output = null;
    this.camera?.getTracks().forEach(t => t.stop()); this.camera = null;
    this.video.onended = null; this.video.pause(); this.video.removeAttribute('src'); this.video.load();
    this.video.srcObject = null; this.video.hidden = true; this.placeholder.hidden = false;
    this.state('Off');
  }
  async start({ mockVideo = false, mockTranscript = false, mockSample = 'alphabet', mockError = false } = {}, retry = 0) {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.RTCPeerConnection || !HTMLCanvasElement.prototype.captureStream)
      throw new Error('This browser does not support camera streaming. Try a current desktop Chromium browser.');
    this.stop();
    const id = this.generation;
    const controller = this.controller = new AbortController();
    const { signal } = controller;
    this.state('Starting');
    try {
      if (mockVideo) {
        this.video.src = '/vendor/practice/' + (mockSample === 'hello' ? 'hello' : 'alphabet') + '.mp4';
        this.video.loop = !mockTranscript;
      } else {
        const camera = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
          facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 15 },
        } });
        if (id !== this.generation) { camera.getTracks().forEach(t => t.stop()); return; }
        this.camera = camera; this.video.srcObject = camera;
      }
      this.video.hidden = false; this.placeholder.hidden = true;
      await this.video.play();
      if (id !== this.generation) return;
      if (mockVideo) this.video.onended = () => {
        if (id !== this.generation) return;
        if (mockTranscript) { this.stop(); this.error('Practice video ended.'); return; }
        this.state('Processing practice video');
        this.endTimer = setTimeout(() => {
          if (id === this.generation) { this.stop(); this.error('Practice video ended.'); }
        }, 6000);
      };
      if (mockTranscript) {
        this.state('Mock transcription');
        this.mockTimer = setTimeout(() => {
          if (id !== this.generation) return;
          if (mockError) { this.stop(); this.error('Simulated recognition error.'); return; }
          this.event({ type: 'slr.transcript.delta', item_id: 'mock-' + id, text: 'Hello' });
          this.mockTimer = setTimeout(() => {
            if (id === this.generation) this.event({ type: 'slr.transcript.done', item_id: 'mock-' + id, text: 'Hello from the test.' });
          }, 500);
        }, 500);
        return;
      }
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { alpha: false });
      const draw = () => {
        const w = this.video.videoWidth, h = this.video.videoHeight;
        if (!w || !h) return;
        const angle = this.rotation();
        const swap = angle === 90 || angle === 270;
        const scale = Math.min(1, 640 / w, 480 / h);
        const width = Math.max(2, Math.round(w * scale)), height = Math.max(2, Math.round(h * scale));
        const cw = swap ? height : width, ch = swap ? width : height;
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
        if (this.video.ended || this.video.paused) { context.fillStyle = '#000'; context.fillRect(0, 0, cw, ch); return; }
        context.save(); context.translate(cw / 2, ch / 2); context.rotate(angle * Math.PI / 180);
        context.drawImage(this.video, -width / 2, -height / 2, width, height); context.restore();
      };
      draw(); this.drawTimer = setInterval(draw, 1000 / 15);
      this.output = canvas.captureStream(15);
      const session = await this.request('/api/session', signal);
      if (id !== this.generation) return;
      const pc = this.peer = new RTCPeerConnection({ iceServers: Array.isArray(session.iceServers) ? session.iceServers : [] });
      attachSigningTracks(pc, this.output);
      let admitted = false;
      const candidates = []; let callId = '', sending = false;
      const flushIce = async () => {
        if (!callId || sending || !candidates.length || id !== this.generation) return;
        const body = iceFragment(candidates.splice(0), pc);
        if (!body) return;
        sending = true;
        try {
          const response = await fetch('/api/candidates', { method: 'POST', signal, body, credentials: 'omit',
            headers: { 'X-Session-Token': session.clientSecret, 'X-Call-Id': callId, 'Content-Type': 'application/trickle-ice-sdpfrag' } });
          if (!response.ok) throw new Error('Network candidate update failed.');
        } catch {
          if (id === this.generation) { this.stop(); this.error('Network setup failed. Start again to reconnect.'); }
        } finally {
          sending = false;
          if (candidates.length && id === this.generation) this.iceTimer = setTimeout(flushIce, 200);
        }
      };
      pc.onicecandidate = event => {
        candidates.push(event.candidate);
        if (callId) { clearTimeout(this.iceTimer); this.iceTimer = setTimeout(flushIce, 200); }
      };
      const channel = this.channel = pc.createDataChannel('sign-speak-events');
      const monitorFeed = () => {
        if (typeof pc.getStats !== 'function') { this.feed('Video delivery cannot be checked in this browser.'); return; }
        let last = null, stalled = 0, unavailable = 0, busy = false;
        const check = async () => {
          if (busy || id !== this.generation) return;
          busy = true;
          try {
            const counters = outboundVideoCounters(await pc.getStats());
            if (id !== this.generation) return;
            if (!counters) {
              if (++unavailable >= 3) this.feed('Video delivery cannot be checked in this browser.');
              return;
            }
            unavailable = 0;
            const progress = counters && counters.frames > (last?.frames ?? 0) && counters.bytes > (last?.bytes ?? 0);
            stalled = progress ? 0 : stalled + 1;
            if (progress) this.feed('Video frames are being sent to IRIS.');
            else if (stalled >= 3) this.feed('No outgoing video detected. Pause and restart translation, then check camera access.');
            else this.feed('Checking outgoing video…');
            last = counters;
          } catch {
            if (id === this.generation) this.feed('Video delivery could not be checked.');
          } finally { busy = false; }
        };
        this.feed('Checking outgoing video…');
        this.feedTimer = setInterval(check, 3000);
        void check();
      };
      channel.onmessage = e => { if (id === this.generation && typeof e.data === 'string' && e.data.length <= 262144) {
        try { const data = JSON.parse(e.data);
          if (data.type === 'session.waiting' && !admitted) this.state(Number(data.queue_position) > 0 ? `IRIS queue · ${Number(data.queue_position)}` : 'Waiting for IRIS');
          if (data.type === 'session.admitted') {
            admitted = true;
            this.state('Live');
            if (!mockVideo) monitorFeed();
            if (mockVideo) {
              this.video.currentTime = 0; this.video.loop = false;
              this.video.play().catch(() => { this.stop(); this.error('Practice video could not play.'); });
            }
          }
          if (data.type === 'error' && !data.fatal) { this.error(providerErrorMessage(data.error?.code)); return; }
          if (data.type === 'error' || data.type === 'session.ended') {
            this.stop(); this.error(providerErrorMessage(data.error?.code || data.reason));
          }
          else this.event(data);
        } catch { /* Ignore malformed provider events. */ }
      } };
      const fail = () => {
        if (id !== this.generation) return;
        // Retry only an admitted session, once. Pausing cancels the timer.
        const reconnect = admitted && retry === 0 && navigator.onLine !== false;
        this.state('Network interrupted');
        this.stop();
        if (!reconnect) { this.error('IRIS disconnected. Check your network and start again.'); return; }
        const stoppedGeneration = this.generation;
        this.state('Reconnecting once · may use IRIS minutes');
        this.reconnectTimer = setTimeout(() => {
          if (stoppedGeneration !== this.generation) return;
          this.start({ mockVideo, mockTranscript, mockSample, mockError }, 1)
            .catch(error => this.error(error.message || 'IRIS reconnection failed.'));
        }, 2000);
      };
      channel.onclose = fail;
      pc.onconnectionstatechange = () => {
        if (id !== this.generation) return;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail();
        else if (pc.connectionState === 'disconnected') {
          this.state('Network interrupted');
          clearTimeout(this.networkTimer);
          this.networkTimer = setTimeout(fail, 10000);
        } else if (pc.connectionState === 'connected') {
          clearTimeout(this.networkTimer);
          if (admitted) this.state('Live');
        }
      };
      await pc.setLocalDescription(await pc.createOffer());
      const answer = await this.request('/api/answer', signal, pc.localDescription.sdp, session.clientSecret);
      if (id !== this.generation) return;
      if (!answer.callId) throw new Error('IRIS did not return a call location.');
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (id !== this.generation) return;
      callId = answer.callId;
      if (!admitted) this.state('Connecting to IRIS');
      await flushIce();
    } catch (error) {
      if (id !== this.generation) return;
      this.stop();
      throw new Error(error.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in your browser settings.' : error.message);
    }
  }
}
