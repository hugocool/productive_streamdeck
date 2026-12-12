import test from './testHarness.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { setImmediate as flush, setTimeout as wait } from 'node:timers/promises';
import { LayerDeck } from '../dist/layerDeck.js';
import { keyMap } from '../dist/keyMap.js';
import { MediaRouter } from '../dist/media.js';

const require = createRequire(import.meta.url);
const controls = require('../dist/macControls.js');
const windows = require('../dist/windowCycle.js');
const trial = require('../dist/edgeTrial.js');
const editor = { id: 8, pid: 72, app: 'editor', x: 0, y: 0 };
const second = { ...editor, id: 9 };
const spotify = { id: 'com.spotify.client', pid: 42, playing: true };
const player = { id: 11, pid: 42, app: spotify.id, x: 200, y: 0 };
const edge = { bundleIdentifier: 'com.microsoft.edgemac', processIdentifier: 68, playing: true };

test('holding selects an active player without resuming or controlling it', async () => {
  const media = new MediaRouter();
  let direct = [spotify];
  let system = edge;
  const actions = [];
  const send = async (_, args) => {
    if (args[0] === 'get') return JSON.stringify(system);
    if (args.length === 3 && args[0] === '-l') return JSON.stringify(direct);
    actions.push(args.slice(3));
    return 'sent';
  };
  assert.equal((await media.playing('editor', send)).id, edge.bundleIdentifier);
  await media.control('nextTrack', spotify.id, send);
  assert.equal((await media.playing('editor', send)).id, spotify.id);
  assert.equal((await media.playing(edge.bundleIdentifier, send)).id, edge.bundleIdentifier);
  await media.control('play', spotify.id, send);
  direct = [{ ...spotify, playing: false }];
  assert.equal((await media.playing(spotify.id, send)).id, edge.bundleIdentifier);
  system = null;
  assert.equal(await media.playing(spotify.id, send), undefined);
  direct = [spotify];
  assert.equal((await media.playing('editor', send)).pid, 42);
  assert.deepEqual(actions, [[spotify.id, '42', 'nextTrack'], [spotify.id, '42', 'play']]);
});

test('hold needs a recoverable source and one visible window belonging to the live PID', () => {
  const rows = [editor, second, player];
  const choose = (list, focus = editor, target = spotify) =>
    windows.playerWindow({ rows: list, focus }, editor, editor.app, target);
  assert.equal(choose(rows).id, 11);
  assert.equal(choose([editor, second]), undefined);
  assert.equal(choose([second, player]), undefined);
  assert.equal(choose([...rows, { ...player, id: 12 }]), undefined);
  assert.equal(choose(rows, second), undefined);
  assert.equal(choose(rows, { ...editor, pid: 81 }), undefined);
  assert.equal(choose(rows, editor, { ...spotify, pid: 77 }), undefined);
  assert.equal(choose([editor, { ...player, app: 'other' }]), undefined);
  assert.equal(choose(rows, editor, { ...spotify, playing: false }), undefined);
  assert.equal(windows.playerWindow({ rows, focus: player }, player, spotify.id, spotify), undefined);
});

/** Use real USB event dispatch, replacing only the device, startup probes and macOS boundaries. */
async function withDeck(exercise) {
  const device = new EventEmitter();
  const deck = new LayerDeck(device, () => assert.fail('Unexpected disconnect'));
  const saved = [{ ...controls }, { ...windows }, { ...trial }];
  const state = { focus: editor, rows: [editor, second, player], events: [] };
  try {
    trial.loadTrial = async () => undefined;
    deck.views.load = deck.views.refresh = deck.voice.init = async () => {};
    controls.watchFrontApp = (publish) => {
      state.publish = publish;
      publish(editor.app);
      return () => {};
    };
    deck.repaint = () => {};
    controls.runControl = async (action) => { state.events.push(action); };
    controls.playingPlayer = async () => spotify;
    windows.focused = async () => ({ id: state.focus.id, pid: state.focus.pid });
    windows.windowSnapshot = async () => ({ focus: state.focus, rows: state.rows });
    windows.raiseWindow = async (id, pid, source) => {
      state.events.push([source.id, source.pid, id, pid]);
      state.focus = state.rows.find((row) => row.id === id && row.pid === pid);
      state.publish(state.focus.app);
    };
    await deck.start();
    deck.rendered = keyMap(deck).map((key) => JSON.stringify(key));
    const key = async (event) => {
      device.emit(event, 2);
      await flush();
    };
    await exercise(state, key, deck);
  } finally {
    deck.close();
    Object.assign(controls, saved[0]);
    Object.assign(windows, saved[1]);
    Object.assign(trial, saved[2]);
  }
}

test('Play waits for release and ignores duplicate key reports', () =>
  withDeck(async ({ events }, key) => {
    await key('down');
    await key('down');
    assert.deepEqual(events, []);
    await key('up');
    await key('up');
    assert.deepEqual(events, ['play']);
  }));

test('holding Play borrows the active player and returns once to the exact original window', () =>
  withDeck(async ({ events }, key) => {
    await key('down');
    await wait(400);
    assert.deepEqual(events, [[8, 72, 11, 42]]);
    await key('up');
    await key('up');
    assert.deepEqual(events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

test('a short tap still toggles if reading the original focus fails', () =>
  withDeck(async ({ events }, key) => {
    windows.focused = async () => { throw Error('Unavailable'); };
    await key('down');
    assert.deepEqual(events, []);
    await key('up');
    assert.deepEqual(events, ['play']);
  }));

test('no active player consumes the hold without changing playback', () =>
  withDeck(async ({ events }, key) => {
    controls.playingPlayer = async () => undefined;
    await key('down');
    await wait(400);
    await key('up');
    assert.deepEqual(events, []);
  }));

test('a manual switch within the source app while waiting cancels entry', () =>
  withDeck(async (state, key) => {
    await key('down');
    state.focus = second;
    await wait(400);
    await key('up');
    assert.deepEqual(state.events, []);
  }));

test('a released lookup cannot raise late or take over a new hold', () =>
  withDeck(async ({ events }, key) => {
    let finish;
    controls.playingPlayer = () => new Promise((resolve) => { finish = resolve; });
    await key('down');
    await wait(400);
    await key('up');
    assert.equal(typeof finish, 'function');
    controls.playingPlayer = async () => spotify;
    await key('down');
    finish(spotify);
    await flush();
    assert.deepEqual(events, []);
    await wait(400);
    await key('up');
    assert.deepEqual(events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

test('release during the native raise returns once after that raise completes', () =>
  withDeck(async ({ events }, key) => {
    let finish;
    const raise = windows.raiseWindow;
    windows.raiseWindow = async (...args) => {
      windows.raiseWindow = raise;
      await new Promise((resolve) => { finish = resolve; });
      await raise(...args);
    };
    await key('down');
    await wait(400);
    await key('up');
    assert.equal(typeof finish, 'function');
    finish();
    await flush();
    assert.deepEqual(events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

for (const [description, change] of [
  ['another window of the player', (state) => { state.focus = { ...player, id: 12 }; }],
  ['a recycled player window', (state) => { state.focus = { ...player, pid: 54 }; }],
  ['the original window disappearing', (state) => { state.rows = [second, player]; }],
  ['the original app restarting', (state) => { state.rows = [{ ...editor, pid: 55 }, player]; }],
  ['a manual switch away and back', (state) => {
    state.publish('chat');
    state.publish(spotify.id);
  }]
]) {
  test('release leaves focus alone after ' + description, () =>
    withDeck(async (state, key) => {
      await key('down');
      await wait(400);
      change(state);
      await key('up');
      assert.deepEqual(state.events, [[8, 72, 11, 42]]);
    }));
}

test('disconnect cancels discovery without a delayed focus change', () =>
  withDeck(async ({ events }, key, deck) => {
    let finish;
    controls.playingPlayer = () => new Promise((resolve) => { finish = resolve; });
    await key('down');
    await wait(400);
    deck.close();
    assert.equal(typeof finish, 'function');
    finish(spotify);
    await flush();
    assert.deepEqual(events, []);
  }));

test('disconnect ends an active hold just once', () =>
  withDeck(async ({ events }, key, deck) => {
    await key('down');
    await wait(400);
    deck.close();
    deck.close();
    await flush();
    assert.deepEqual(events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

test('release waits for a dispatched player activation without repeating the raise', () =>
  withDeck(async (state, key) => {
    const raise = windows.raiseWindow;
    windows.raiseWindow = async (id, pid, source) => {
      windows.raiseWindow = raise;
      state.events.push([source.id, source.pid, id, pid]);
    };
    await key('down');
    await wait(400);
    await key('up');
    state.focus = player;
    state.publish(player.app);
    await wait(120);
    assert.deepEqual(state.events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

test('an intervening third window cancels an unconfirmed activation', () =>
  withDeck(async (state, key) => {
    const raise = windows.raiseWindow;
    windows.raiseWindow = async (id, pid, source) => {
      windows.raiseWindow = raise;
      state.events.push([source.id, source.pid, id, pid]);
      state.focus = second;
    };
    await key('down');
    await wait(400);
    state.focus = player;
    state.publish(player.app);
    await key('up');
    assert.deepEqual(state.events, [[8, 72, 11, 42]]);
  }));

test('the next hold waits for both window and app confirmation of the return', () =>
  withDeck(async (state, key) => {
    await key('down');
    await wait(400);
    const raise = windows.raiseWindow;
    windows.raiseWindow = async (id, pid, source) => {
      windows.raiseWindow = raise;
      state.events.push([source.id, source.pid, id, pid]);
    };
    await key('up');
    await key('down');
    state.focus = editor;
    await wait(100);
    state.publish(editor.app);
    await wait(400);
    await key('up');
    assert.deepEqual(state.events, [[8, 72, 11, 42], [11, 42, 8, 72], [8, 72, 11, 42], [11, 42, 8, 72]]);
  }));

test('only player entry requires uniqueness across all windows, including minimized windows', () =>
  withDeck(async (state, key) => {
    const raise = windows.raiseWindow;
    windows.raiseWindow = async (id, pid, source, mode) => {
      const owned = [...state.rows, { ...player, id: 12, minimized: true }].filter((w) => w.pid === pid);
      if (mode === 'raise-player' && owned.length !== 1) throw Error('Ambiguous');
      await raise(id, pid, source);
    };
    await key('down');
    await wait(400);
    await key('up');
    assert.deepEqual(state.events, []);
  }));

test('a tap during return cannot toggle the transient player before the app watcher catches up', () =>
  withDeck(async (state, key) => {
    await key('down');
    await wait(400);
    windows.raiseWindow = async (id, pid, source) => {
      state.events.push([source.id, source.pid, id, pid]);
      state.focus = editor;
    };
    await key('up');
    await key('down');
    await key('up');
    assert.deepEqual(state.events, [[8, 72, 11, 42], [11, 42, 8, 72]]);
    state.publish(editor.app);
    await wait(100);
    assert.deepEqual(state.events, [[8, 72, 11, 42], [11, 42, 8, 72], 'play']);
  }));
