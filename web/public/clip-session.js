const MAX_BYTES = 8 * 1024 * 1024;
const MAX_MS = 10000;

export function mp4Type(Recorder) {
  if (!Recorder?.isTypeSupported) return '';
  return ['video/mp4;codecs=avc1.42E01E', 'video/mp4'].find(type => Recorder.isTypeSupported(type)) || '';
}

// Recording, review and upload are separate actions. Cancel never uploads.
export class ClipSession {
  constructor({ video, placeholder, rotation, state, result, error, devices = globalThis.navigator?.mediaDevices,
    Recorder = globalThis.MediaRecorder, fetcher = globalThis.fetch, urls = globalThis.URL }) {
    Object.assign(this, { video, placeholder, rotation, state, result, error, devices, Recorder, fetcher, urls });
    this.generation = 0;
  }
  releaseCamera() {
    clearInterval(this.drawTimer); clearTimeout(this.recordTimer);
    this.output?.getTracks().forEach(track => track.stop()); this.output = null;
    this.camera?.getTracks().forEach(track => track.stop()); this.camera = null;
  }
  stop() {
    this.generation++;
    this.controller?.abort(); this.controller = null;
    clearTimeout(this.uploadTimer);
    if (this.recorder) {
      this.recorder.onstop = this.recorder.ondataavailable = this.recorder.onerror = null;
      if (this.recorder.state !== 'inactive') try { this.recorder.stop(); } catch { /* Already stopped. */ }
      this.recorder = null;
    }
    this.releaseCamera();
    if (this.url) this.urls.revokeObjectURL(this.url);
    this.url = this.blob = null;
    this.video.pause(); this.video.srcObject = null; this.video.removeAttribute('src');
    this.video.controls = false; this.video.load(); this.video.hidden = true; this.placeholder.hidden = false;
    this.state('Off');
  }
  async record() {
    const type = mp4Type(this.Recorder);
    if (!type || !this.devices?.getUserMedia) throw new Error('This browser cannot record MP4 clips. Try a supported browser or realtime translation.');
    this.stop();
    const generation = this.generation;
    this.state('Starting clip');
    try {
      const camera = await this.devices.getUserMedia({ audio: false, video: {
        facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 15 },
      } });
      if (generation !== this.generation) { camera.getTracks().forEach(track => track.stop()); return; }
      this.camera = camera; this.video.srcObject = camera;
      this.video.hidden = false; this.placeholder.hidden = true;
      await this.video.play();
      if (generation !== this.generation) return;
      let stream = camera;
      const angle = this.rotation();
      if (angle) {
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
        const w = this.video.videoWidth, h = this.video.videoHeight, swap = angle === 90 || angle === 270;
        if (!ctx || !canvas.captureStream || !w || !h) throw new Error('Clip rotation is unavailable in this browser. Set rotation to 0° and retry.');
        canvas.width = swap ? h : w; canvas.height = swap ? w : h;
        const draw = () => { ctx.save(); ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate(angle * Math.PI / 180); ctx.drawImage(this.video, -w / 2, -h / 2, w, h); ctx.restore(); };
        draw(); this.drawTimer = setInterval(draw, 1000 / 15);
        stream = this.output = canvas.captureStream(15);
      }
      const recorder = this.recorder = new this.Recorder(stream, { mimeType: type, videoBitsPerSecond: 500000 });
      const chunks = []; let size = 0;
      recorder.ondataavailable = ({ data }) => {
        if (generation !== this.generation || !data.size) return;
        size += data.size;
        if (size > MAX_BYTES) { this.stop(); this.error('Clip exceeds the 8 MB limit. Record a shorter clip.'); return; }
        chunks.push(data);
      };
      recorder.onerror = () => { if (generation === this.generation) { this.stop(); this.error('Clip recording failed. Try again.'); } };
      recorder.onstop = () => {
        if (generation !== this.generation) return;
        this.recorder = null; this.releaseCamera(); this.video.srcObject = null;
        if (!size) { this.stop(); this.error('No video was recorded. Try again.'); return; }
        this.blob = new Blob(chunks, { type: 'video/mp4' });
        this.seconds = Math.min(MAX_MS, performance.now() - this.started) / 1000;
        this.url = this.urls.createObjectURL(this.blob); this.video.src = this.url; this.video.controls = true;
        this.state('Clip ready');
      };
      this.started = performance.now(); recorder.start(250);
      this.state('Recording clip');
      this.recordTimer = setTimeout(() => this.finish(), MAX_MS);
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop();
      throw new Error(error?.name === 'NotAllowedError' ? 'Camera permission was denied.' : error.message || 'Clip recording failed.');
    }
  }
  finish() {
    if (this.recorder?.state === 'recording') this.recorder.stop();
  }
  async translate() {
    if (!this.blob || this.controller) return;
    const generation = this.generation, controller = this.controller = new AbortController();
    this.state('Translating clip');
    this.uploadTimer = setTimeout(() => controller.abort(), 75000);
    try {
      const response = await this.fetcher.call(globalThis, '/api/clip', { method: 'POST', signal: controller.signal,
        credentials: 'omit', headers: { 'Content-Type': 'video/mp4' }, body: this.blob });
      const data = await response.json();
      if (!response.ok || typeof data.text !== 'string' || !data.text.trim())
        throw new Error(data.error || 'Clip translation failed.');
      if (generation !== this.generation) return;
      const seconds = this.seconds;
      this.stop(); this.result(data.text.slice(0, 2000).trim(), data.seconds, seconds);
    } catch (error) {
      if (generation !== this.generation) return;
      const timedOut = controller.signal.aborted;
      this.stop();
      this.error(timedOut ? 'Clip request timed out. Check usage before retrying.' : error.message || 'Clip translation failed.');
    }
  }
}
