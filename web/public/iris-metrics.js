// Only timing and cumulative usage are kept. No transcript content is retained.
export class IrisMetrics {
  constructor(now = () => performance.now()) { this.now = now; this.active = false; }
  begin() {
    if (this.active) return;
    this.active = true; this.reported = false; this.seconds = 0; this.startedAt = this.now();
    this.starts = new Map(); this.stops = new Map();
  }
  end() {
    const summary = this.active ? { unreported: !this.reported, elapsedSeconds: Math.max(0, (this.now() - this.startedAt) / 1000) } : null;
    this.active = false; this.starts?.clear(); this.stops?.clear();
    return summary;
  }
  remember(map, id, time) {
    if (!map.has(id) && map.size >= 64) map.delete(map.keys().next().value);
    if (!map.has(id)) map.set(id, time);
  }
  observe(data) {
    if (!this.active || !data || typeof data !== 'object') return {};
    const id = typeof data.item_id === 'string' ? data.item_id.slice(0, 128) : '';
    const now = this.now(), result = {};
    if (data.type === 'usage.update') {
      const seconds = data.usage?.input_seconds;
      if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= 1e9) {
        this.reported = true;
        if (seconds > this.seconds) { result.usageDelta = seconds - this.seconds; this.seconds = seconds; }
      }
    } else if (data.type === 'sign_activity_detection.activity') {
      if (data.state === 'signing') {
        this.remember(this.starts, id, now); result.status = 'Signing detected';
      } else if (typeof data.state === 'string') {
        result.status = 'Waiting for the next sign';
      }
    } else if (data.type === 'slr.started') {
      this.remember(this.starts, id, now); result.status = 'Signing detected';
    } else if (data.type === 'slr.stopped') {
      this.remember(this.stops, id, now); result.status = 'Finishing translation';
    } else if (data.type === 'slr.transcript.delta') {
      const start = this.starts.get(id) ?? this.starts.get('');
      if (start !== undefined && typeof data.text === 'string' && data.text.trim()) {
        result.latency = `${((now - start) / 1000).toFixed(1)}s to preview`;
        this.starts.delete(id); this.starts.delete('');
      }
    } else if (data.type === 'slr.transcript.done') {
      const stop = this.stops.get(id) ?? this.stops.get('');
      if (stop !== undefined) result.latency = `${((now - stop) / 1000).toFixed(1)}s to final`;
      this.starts.delete(id); this.starts.delete(''); this.stops.delete(id); this.stops.delete('');
      result.status = 'Ready for the next sign';
    }
    return result;
  }
}
