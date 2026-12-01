import test from 'node:test';
import assert from 'node:assert/strict';
import { trackServiceConnection } from '../assets/common.js';

function browser(t, online = true) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const events = new EventTarget();
  const navigator = { onLine: online };
  const listeners = new Set();
  const cleanups = [];
  const window = {
    addEventListener(type, listener) {
      listeners.add(listener);
      events.addEventListener(type, listener);
    },
    removeEventListener(type, listener) {
      listeners.delete(listener);
      events.removeEventListener(type, listener);
    }
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
  t.after(() => {
    for (const cleanup of cleanups) cleanup();
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  });
  return {
    navigator,
    listeners,
    cleanup(callback) { cleanups.push(callback); },
    dispatch(type) { events.dispatchEvent(new Event(type)); }
  };
}

test('offline startup stays offline until online recovery and a successful request', (t) => {
  const env = browser(t, false);
  const statuses = [];
  let recoveries = 0;
  const connection = trackServiceConnection((status) => statuses.push(status), () => recoveries++);
  env.cleanup(() => connection.dispose());
  connection.realtime('SUBSCRIBED');
  connection.succeeded();
  connection.failed();
  assert.deepEqual(statuses, ['offline']);
  env.navigator.onLine = true;
  env.dispatch('online');
  assert.equal(recoveries, 1);
  assert.deepEqual(statuses, ['offline', 'reconnecting']);
  connection.succeeded();
  assert.equal(statuses.at(-1), 'connected');
});

test('stale realtime subscriptions cannot override a failed request', (t) => {
  const env = browser(t);
  const statuses = [];
  const connection = trackServiceConnection((status) => statuses.push(status), () => {});
  env.cleanup(() => connection.dispose());
  connection.realtime('SUBSCRIBED');
  assert.deepEqual(statuses, ['reconnecting']);
  connection.succeeded();
  connection.failed();
  connection.realtime('SUBSCRIBED');
  assert.deepEqual(statuses, ['reconnecting', 'connected', 'reconnecting']);
  connection.succeeded();
  assert.equal(statuses.at(-1), 'connected');
});

test('successful requests provide polling fallback when realtime is unavailable', (t) => {
  const env = browser(t);
  const statuses = [];
  const connection = trackServiceConnection((status) => statuses.push(status), () => {});
  env.cleanup(() => connection.dispose());
  connection.succeeded();
  connection.realtime('CHANNEL_ERROR');
  connection.realtime('SUBSCRIBED');
  connection.realtime('TIMED_OUT');
  connection.realtime('CLOSED');
  connection.succeeded();
  assert.deepEqual(statuses, ['reconnecting', 'polling', 'connected', 'polling']);
});

test('offline and online events invalidate previously successful requests', (t) => {
  const env = browser(t);
  const statuses = [];
  let recoveries = 0;
  const connection = trackServiceConnection((status) => statuses.push(status), () => recoveries++);
  env.cleanup(() => connection.dispose());
  connection.realtime('SUBSCRIBED');
  connection.succeeded();
  // The event itself must suffice, even before navigator updates.
  env.dispatch('offline');
  connection.realtime('SUBSCRIBED');
  connection.succeeded();
  assert.equal(statuses.at(-1), 'offline');
  env.dispatch('online');
  connection.realtime('SUBSCRIBED');
  assert.equal(statuses.at(-1), 'reconnecting');
  connection.succeeded();
  env.dispatch('online');
  assert.equal(statuses.at(-1), 'reconnecting');
  assert.equal(recoveries, 2);
  assert.deepEqual(statuses, [
    'reconnecting', 'connected', 'offline', 'reconnecting', 'connected', 'reconnecting'
  ]);
});

test('disposal removes listeners and suppresses notifications and recovery', (t) => {
  const env = browser(t);
  const statuses = [];
  let recoveries = 0;
  const connection = trackServiceConnection((status) => statuses.push(status), () => recoveries++);
  assert.equal(env.listeners.size, 2);
  connection.dispose();
  connection.dispose();
  assert.equal(env.listeners.size, 0);
  env.dispatch('offline');
  env.dispatch('online');
  connection.succeeded();
  connection.failed();
  connection.realtime('SUBSCRIBED');
  assert.deepEqual(statuses, ['reconnecting']);
  assert.equal(recoveries, 0);
});
