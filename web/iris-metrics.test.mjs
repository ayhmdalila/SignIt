import test from 'node:test';
import assert from 'node:assert/strict';
import { IrisMetrics } from './public/iris-metrics.js';

test('counts cumulative provider usage once and marks unreported sessions', () => {
  const metrics = new IrisMetrics();
  assert.deepEqual(metrics.observe({ type: 'usage.update', usage: { input_seconds: 4 } }), {});
  metrics.begin();
  const report = input_seconds => metrics.observe({ type: 'usage.update', usage: { input_seconds } });
  assert.deepEqual(report(3), { usageDelta: 3 });
  metrics.begin();
  assert.deepEqual(report(3), {});
  assert.deepEqual(report(2), {});
  assert.deepEqual(report(Infinity), {});
  assert.deepEqual(report('8'), {});
  assert.deepEqual(report(5.5), { usageDelta: 2.5 });
  assert.equal(metrics.end().unreported, false);
  metrics.begin();
  assert.equal(metrics.end().unreported, true);
  assert.equal(metrics.end(), null);
});

test('estimates connected time only for sessions without a report', () => {
  let time = 0;
  const metrics = new IrisMetrics(() => time);
  metrics.begin(); time = 3500;
  assert.deepEqual(metrics.end(), { unreported: true, elapsedSeconds: 3.5 });
  metrics.begin();
  metrics.observe({ type: 'usage.update', usage: { input_seconds: 0 } });
  time = 5000;
  assert.deepEqual(metrics.end(), { unreported: false, elapsedSeconds: 1.5 });
});

test('tracks signing, preview and final latency without retaining text', () => {
  let time = 0;
  const metrics = new IrisMetrics(() => time);
  metrics.begin();
  assert.equal(metrics.observe({ type: 'sign_activity_detection.activity', state: 'signing' }).status, 'Signing detected');
  time = 1200;
  assert.deepEqual(metrics.observe({ type: 'slr.transcript.delta', item_id: 'a', text: 'private' }), { latency: '1.2s to preview' });
  time = 2000;
  assert.equal(metrics.observe({ type: 'slr.stopped', item_id: 'a' }).status, 'Finishing translation');
  time = 2700;
  assert.deepEqual(metrics.observe({ type: 'slr.transcript.done', item_id: 'a', text: 'private' }),
    { latency: '0.7s to final', status: 'Ready for the next sign' });
  assert.equal(metrics.starts.size + metrics.stops.size, 0);
  assert.equal(JSON.stringify([...metrics.starts, ...metrics.stops]).includes('private'), false);
});

test('bounds timing maps for incomplete provider events', () => {
  const metrics = new IrisMetrics(() => 1);
  metrics.begin();
  for (let i = 0; i < 100; i++) {
    metrics.observe({ type: 'slr.started', item_id: String(i) });
    metrics.observe({ type: 'slr.stopped', item_id: String(i) });
  }
  assert.equal(metrics.starts.size, 64);
  assert.equal(metrics.stops.size, 64);
  metrics.end();
  assert.equal(metrics.starts.size + metrics.stops.size, 0);
});
