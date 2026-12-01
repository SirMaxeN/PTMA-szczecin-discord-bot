import test from 'node:test';
import assert from 'node:assert/strict';
import { VisibilityPlayback } from '../activity/VisibilityPlayback.js';

function fakeDocument() {
  const listeners = {};
  return {
    visibilityState: 'visible',
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    removeEventListener(type) {
      delete listeners[type];
    },
    hide(hidden) {
      this.visibilityState = hidden ? 'hidden' : 'visible';
      listeners.visibilitychange?.();
    },
    listeners,
  };
}

function fakePlayer() {
  return {
    failed: false,
    calls: [],
    start() {
      this.calls.push('start');
    },
    stop() {
      this.calls.push('stop');
    },
  };
}

function fakeObserver() {
  const state = { observed: [], disconnected: false };
  const create = (callback) => {
    state.callback = callback;
    return {
      observe: (target) => state.observed.push(target),
      disconnect: () => (state.disconnected = true),
    };
  };
  const show = (target, ratio) =>
    state.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }]);
  return { state, create, show };
}

test('cameras play only while at least half visible', () => {
  const document = fakeDocument();
  const observer = fakeObserver();
  const playback = new VisibilityPlayback(document, observer.create);
  const first = {};
  const second = {};
  const a = fakePlayer();
  const b = fakePlayer();
  playback.add(first, a);
  playback.add(second, b);
  assert.deepEqual(observer.state.observed, [first, second]);
  assert.deepEqual(a.calls, []);
  observer.show(first, 1);
  observer.show(second, 0.2);
  assert.deepEqual(a.calls, ['start']);
  assert.deepEqual(b.calls, []);
  // Scrolling to the second camera swaps which stream runs.
  observer.show(first, 0.1);
  observer.show(second, 0.9);
  assert.deepEqual(a.calls, ['start', 'stop']);
  assert.deepEqual(b.calls, ['start']);
  // Repeated observations with the same visibility do not restart playback.
  observer.show(second, 1);
  assert.deepEqual(b.calls, ['start']);
});

test('hiding the Activity stops visible cameras and showing it resumes them', () => {
  const document = fakeDocument();
  const observer = fakeObserver();
  const playback = new VisibilityPlayback(document, observer.create);
  const card = {};
  const player = fakePlayer();
  playback.add(card, player);
  observer.show(card, 1);
  document.hide(true);
  document.hide(false);
  assert.deepEqual(player.calls, ['start', 'stop', 'start']);
});

test('a failed camera keeps its error until the viewer retries', () => {
  const document = fakeDocument();
  const observer = fakeObserver();
  const playback = new VisibilityPlayback(document, observer.create);
  const card = {};
  const player = fakePlayer();
  playback.add(card, player);
  observer.show(card, 1);
  player.failed = true;
  observer.show(card, 0);
  observer.show(card, 1);
  assert.deepEqual(player.calls, ['start', 'stop']);
});

test('without IntersectionObserver every camera starts immediately', () => {
  const document = fakeDocument();
  const playback = new VisibilityPlayback(document, null);
  const player = fakePlayer();
  playback.add({}, player);
  assert.deepEqual(player.calls, ['start']);
  playback.destroy();
  assert.deepEqual(player.calls, ['start', 'stop']);
  assert.equal(document.listeners.visibilitychange, undefined);
});
