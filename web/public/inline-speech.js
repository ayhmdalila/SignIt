export class InlineSpeech {
  constructor({ state, ended }) {
    this.state = state; this.ended = ended; this.generation = 0;
  }
  async enable() {
    if (this.loading) return;
    this.loading = true;
    let stage = 'Audio output';
    try {
      this.state('Starting audio…', false);
      this.context ||= new AudioContext();
      await Promise.race([this.context.resume(), new Promise((_, reject) => setTimeout(() => reject(new Error()), 10000))]);
      if (!this.voice) {
        stage = 'Voice download';
        this.state('Loading English voice…', false);
        const { PhononTTS } = await import('/vendor/tts/index.js');
        let timer, expired = false;
        const load = PhononTTS.load({ lang: 'en', device: 'cpu', threads: 1,
          onProgress: ({ loaded, total }) => { if (!expired) this.state(total ? `Loading voice · ${Math.round(100 * loaded / total)}%` : 'Loading voice…', false); } });
        load.then(voice => { if (expired) voice.dispose(); }, () => {});
        try {
          this.voice = await Promise.race([load, new Promise((_, reject) => {
            timer = setTimeout(() => { expired = true; reject(new Error()); }, 120000);
          })]);
        } finally { clearTimeout(timer); }
      }
      this.state('Voice ready.', true);
    } catch { this.state(`${stage} failed. Check browser audio and your connection, then retry.`, false); }
    finally { this.loading = false; }
  }
  async speak(text) {
    if (!this.voice || !this.context || this.source || typeof text !== 'string' || !text.trim() || text.length > 2000)
      throw new Error('Enable the voice before speaking.');
    const generation = ++this.generation;
    const wav = await this.voice.synthWav(text);
    if (generation !== this.generation) return false;
    const buffer = await this.context.decodeAudioData(await wav.arrayBuffer());
    if (generation !== this.generation) return false;
    const source = this.context.createBufferSource(); this.source = source;
    source.buffer = buffer; source.connect(this.context.destination);
    source.onended = () => { if (this.source === source) { this.source = null; this.ended(); } };
    source.start(); return true;
  }
  stop() {
    this.generation++;
    const source = this.source; this.source = null;
    try { source?.stop(); } catch { /* Already stopped. */ }
  }
  dispose() { this.stop(); this.voice?.dispose(); this.context?.close(); }
}
