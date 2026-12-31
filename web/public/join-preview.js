// Camera frames remain local. The stream is released before Zoom starts.
export class JoinPreview {
  constructor({ video, getMedia, state }) {
    Object.assign(this, { video, getMedia, state });
    this.generation = 0;
    this.stream = null;
  }
  stop() {
    this.generation++;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.state('off');
  }
  async start() {
    this.stop();
    const generation = this.generation;
    this.state('requesting');
    try {
      const stream = await this.getMedia({ audio: false, video: {
        facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 },
      } });
      if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      if (generation === this.generation) this.state('on');
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop();
      const message = error?.name === 'NotAllowedError' ? 'Camera permission was denied.'
        : error?.name === 'NotFoundError' ? 'No camera was found.'
        : error?.name === 'NotReadableError' ? 'The camera is in use or unavailable.'
        : 'Camera preview is unavailable in this browser.';
      this.state('error', message);
    }
  }
}
