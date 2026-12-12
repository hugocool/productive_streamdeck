import assert from 'node:assert/strict';
import test from './testHarness.mjs';
import { Layers, tabPage, speechGesture } from '../dist/core/layers.js';
import { recallPlan } from '../dist/core/savedViews.js';

test('tap latches, tap again returns, and a hold restores the prior layer', () => {
  const keys = new Layers();
  keys.down(4, 0);
  keys.up(4, 100);
  assert.equal(keys.layer, 'system');
  keys.down(9, 200);
  assert.equal(keys.layer, 'work');
  keys.up(9, 900);
  assert.equal(keys.layer, 'system');
  keys.down(4, 1200);
  keys.up(4, 1250);
  assert.equal(keys.layer, 'home');
});
test('quick modifier chord is temporary, even on reversed release', () => {
  const keys = new Layers();
  keys.down(14, 0);
  keys.down(1, 50);
  assert.equal(keys.layer, 'app');
  keys.up(14, 70);
  keys.up(1, 90);
  assert.equal(keys.layer, 'home');
});
test('picker pages preserve identity and start at active tab', () => {
  const tabs = Array.from({ length: 19 }, (_, i) => ({ id: String(i), title: 'Title' }));
  const result = tabPage({ windowId: 'w', tabs, activeId: '9' });
  assert.equal(result.page, 1);
  assert.equal(result.items[1].id, '9');
  assert.equal(tabPage({ windowId: 'w', tabs, activeId: '9' }, 9).items.length, 3);
});
test('dictation supports toggle and press-to-talk', () => {
  assert.equal(speechGesture('idle', 'down', 0), 'start');
  assert.equal(speechGesture('recording', 'up', 50), 'none');
  assert.equal(speechGesture('recording', 'down', 0), 'stop');
  assert.equal(speechGesture('recording', 'up', 550), 'stop');
});
test('recall validates all monitor assignments before planning any changes', () => {
  const saved = { 1: 'A', 2: 'B', 3: 'C' };
  assert.deepEqual(
    recallPlan(saved, saved, '2').steps.map((s) => s.args),
    [
      ['workspace', 'A'],
      ['workspace', 'B'],
      ['workspace', 'C'],
      ['focus-monitor', '2']
    ]
  );
  assert.throws(() => recallPlan(saved, { 1: 'A', 2: 'B' }, '1'));
  assert.throws(() => recallPlan(saved, { 1: 'B', 2: 'A', 3: 'C' }, '1'));
});

test('home, borrowed controls and picker occupy 15 keys with predictable positions', async () => {
  const { keyMap } = await import('../dist/keyMap.js');
  const state = {
    layers: new Layers(),
    app: 'com.microsoft.edgemac',
    voice: { state: 'idle', language: 'EN' },
    views: { slots: [null, null, null, null], online: false, current: -1 },
    page: 0
  };
  const home = keyMap(state);
  assert.equal(home.length, 15);
  assert.deepEqual(
    home.slice(10).map((k) => k?.action),
    ['back', 'newTab', 'prevTab', 'nextTab', 'app']
  );
  assert.equal(home[1].action, 'search');
  state.layers.down(4, 0);
  assert.equal(keyMap(state)[5].action, 'volDown');
  state.layers.up(4, 500);
  state.layers.down(14, 600);
  state.layers.up(14, 700);
  assert.equal(keyMap(state)[5].action, 'tabs');
  state.picker = { windowId: 'w', tabs: [{ id: 'one', title: 'A&B' }], activeId: 'one' };
  assert.equal(keyMap(state)[0].tabId, 'one');
  assert.equal(keyMap(state)[0].active, true);
  state.voice.state = 'recording';
  assert.equal(keyMap(state)[0].action, 'dictate');
});

test('USB chords resolve modifiers before actions and stale app keys are inert', async () => {
  const { createRequire } = await import('node:module');
  const controls = createRequire(import.meta.url)('../dist/macControls.js');
  const watch = controls.watchFrontApp;
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  const device = new EventEmitter();
  device.ICON_SIZE = 72;
  device.fillKeyBuffer = async (_, pixels) => assert.equal(pixels.length, 72 * 72 * 3);
  const deck = new LayerDeck(device, () => assert.fail('Disconnect'));
  const actions = [];
  deck.press = async (key) => {
    actions.push(key.action);
  };
  deck.views.load = deck.views.refresh = deck.voice.init = async () => {};
  try {
    controls.watchFrontApp = () => () => {};
    await deck.start();
    deck.stopWatching();
    deck.app = 'com.microsoft.edgemac';
    deck.repaint();
    for (let i = 0; i < 100 && deck.drawing; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    deck.app = 'us.zoom.xos';
    device.emit('down', 10);
    await Promise.resolve();
    assert.deepEqual(actions, []);
    deck.app = 'com.microsoft.edgemac';
    device.emit('down', 5);
    device.emit('down', 14);
    await Promise.resolve();
    assert.deepEqual(actions, ['tabs']);
    device.emit('up', 5);
    device.emit('up', 14);
    await Promise.resolve();
    assert.equal(deck.layers.layer, 'home');
    await new Promise((resolve) => setImmediate(resolve));
    device.emit('down', 11);
    device.emit('down', 14);
    await Promise.resolve();
    assert.deepEqual(actions, ['tabs', 'find']);
    device.emit('up', 11);
    device.emit('up', 14);
    await new Promise((resolve) => setImmediate(resolve));
    device.emit('down', 14);
    device.emit('down', 10);
    await Promise.resolve();
    assert.deepEqual(actions, ['tabs', 'find', 'forward']);
    device.emit('up', 10);
    device.emit('up', 14);
    await Promise.resolve();
    deck.app = 'com.google.Chrome';
    device.emit('down', 14);
    device.emit('down', 11);
    await Promise.resolve();
    assert.deepEqual(actions, ['tabs', 'find', 'forward']);
    device.emit('up', 11);
    device.emit('up', 14);
  } finally {
    controls.watchFrontApp = watch;
    deck.close();
  }
});

test('picker titles render into exactly one RGB key, including special characters', async () => {
  const { renderKey } = await import('../dist/keyImage.js');
  for (const label of ['<Title & test>', '   ', '🧑🏻‍💻', 'A very long name for a visual picker']) {
    const pixels = await renderKey({ action: 'tab', number: 1, label }, 72);
    assert.equal(pixels.length, 72 * 72 * 3);
  }
});

test('System has separate brightness controls and Sleep requires a deliberate hold', async () => {
  const { keyMap } = await import('../dist/keyMap.js');
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  const device = new EventEmitter();
  const deck = new LayerDeck(device, () => assert.fail('Disconnect'));
  const actions = [];
  deck.press = async (key) => {
    actions.push(key.action);
  };
  deck.layers.down(4, 0);
  deck.layers.up(4, 100);
  const keys = keyMap(deck);
  assert.equal(keys[12]?.action, 'dim');
  assert.equal(keys[13]?.action, 'bright');
  assert.equal(keys[3]?.action, 'sleep');
  deck.rendered = keys.map((key) => JSON.stringify(key));
  deck.down(3);
  deck.up(3);
  assert.deepEqual(actions, []);
  deck.down(3);
  deck.down(4);
  deck.up(4);
  deck.up(3);
  assert.deepEqual(actions, []);
  deck.down(4);
  deck.up(4);
  deck.down(3);
  await new Promise((resolve) => setTimeout(resolve, 2050));
  deck.up(3);
  assert.deepEqual(actions, ['sleep']);
  deck.close();
});

test('isolated trial rejects a moved tab, a mixed window or a stale session', async () => {
  const { checkGroup } = await import('../dist/edgeTrial.js');
  const windows = [1, 2, 3].map((i) => ({
    windowId: i,
    targetId: String(i),
    bounds: { left: 500 * i, top: 0, width: 500, height: 500 }
  }));
  const spec = { session: 'edge', windows };
  assert.doesNotThrow(() => checkGroup(spec, 'edge', windows));
  const malformed = structuredClone(spec);
  malformed.windows[1].bounds.width = -1;
  assert.throws(() => checkGroup(malformed, 'edge', windows));
  assert.throws(() => checkGroup(spec, 'old', windows));
  assert.throws(() => checkGroup(spec, 'edge', [...windows, { windowId: 3, targetId: 'other' }]));
  assert.throws(() => checkGroup(spec, 'edge', [...windows.slice(1), { windowId: 4, targetId: '1' }]));
});
test('trial keys replace offline actions only for an explicitly configured trial', async () => {
  const { keyMap } = await import('../dist/keyMap.js');
  const deck = {
    layers: new Layers(),
    app: 'com.microsoft.edgemac',
    voice: { state: 'idle', language: 'EN' },
    views: { slots: [], online: false, current: -1 },
    trial: true,
    page: 0
  };
  assert.equal(keyMap(deck)[1].label, 'Spotlight');
  assert.deepEqual(
    keyMap(deck)
      .slice(5, 9)
      .map((k) => k?.action),
    ['home', 'shopping', undefined, 'switch']
  );
  deck.pending = 'abc';
  deck.layers.down(9, 0);
  assert.deepEqual(
    keyMap(deck)
      .slice(10, 13)
      .map((k) => k?.action),
    ['stay', 'remind', 'accept']
  );
  deck.layers.up(9, 500);
  deck.trial = 'invalid';
  deck.views.slots = [{ name: 'Private' }];
  assert.equal(keyMap(deck)[5].action, 'error');
  deck.layers.down(14, 0);
  assert.equal(keyMap(deck)[10].action, 'forward');
  assert.equal(keyMap(deck)[11].action, 'find');
});

test('rapid audio keys run in order even during a workspace switch and report the system level', async () => {
  const { createRequire } = await import('node:module');
  const windows = createRequire(import.meta.url)('../dist/windowCycle.js');
  const focused = windows.focused;
  windows.focused = async () => ({ id: 8, pid: 72 });
  const controls = createRequire(import.meta.url)('../dist/macControls.js');
  const { keyMap } = await import('../dist/keyMap.js');
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  const deck = new LayerDeck(new EventEmitter(), () => assert.fail('Disconnect'));
  const original = controls.runControl;
  const calls = [];
  controls.runControl = async (action) => {
    calls.push(action);
    await Promise.resolve();
    if (action === 'volUp') return '24%';
    if (action === 'mute') return 'Muted';
  };
  try {
    deck.working = true;
    deck.layers.down(4, 0);
    deck.layers.up(4, 1);
    deck.rendered = keyMap(deck).map((k) => JSON.stringify(k));
    for (const i of [5, 5, 6, 10, 11, 2]) {
      deck.down(i);
      deck.up(i);
    }
    await deck.audio;
    assert.deepEqual(calls, ['volDown', 'volDown', 'volUp', 'prevTrack', 'nextTrack', 'play']);
    assert.equal(deck.volume, '24%');
    deck.down(7);
    deck.up(7);
    await deck.audio;
    assert.equal(calls.at(-1), 'mute');
    assert.equal(deck.audioFeedback, 2);
  } finally {
    windows.focused = focused;
    controls.runControl = original;
    deck.close();
  }
});

test('AeroSpace uses the original Home focus and only switches to the three enrolled windows', async () => {
  const { workspacePlan } = await import('../dist/edgeTrial.js');
  const spec = { homeId: 101, homePid: 11, shopPid: 22, shopIds: [201, 202, 203], monitors: ['a', 'b', 'c'] };
  const screens = [1, 2, 3].flatMap((i) =>
    [true, false].map((active) => ({
      workspace: active ? String(i) : 'FF-Shop-' + i,
      'monitor-id': i,
      'monitor-name': spec.monitors[i - 1],
      'workspace-is-visible': active
    }))
  );
  const windows = [
    { 'window-id': 101, 'app-pid': 11, workspace: '1' },
    ...[1, 2, 3].map((i) => ({ 'window-id': 200 + i, 'app-pid': 22, workspace: 'FF-Shop-' + i }))
  ];
  const shop = workspacePlan(spec, screens, windows, 'switch');
  assert.deepEqual(shop.steps, [
    ['workspace', 'FF-Shop-2'],
    ['workspace', 'FF-Shop-3'],
    ['workspace', 'FF-Shop-1'],
    ['focus', '--window-id', '201']
  ]);
  const active = screens.map((s) => ({ ...s, 'workspace-is-visible': !s['workspace-is-visible'] }));
  const home = workspacePlan(spec, active, windows, 'switch');
  assert.deepEqual(home.steps, [
    ['workspace', '2'],
    ['workspace', '3'],
    ['workspace', '1'],
    ['focus', '--window-id', '101']
  ]);
  assert.throws(() => workspacePlan(spec, screens, windows.slice(1), 'shopping'));
  assert.throws(() => workspacePlan(spec, screens.slice(1), windows, 'shopping'));
  assert.throws(() =>
    workspacePlan(
      spec,
      screens,
      [...windows, { 'window-id': 302, 'app-pid': 33, workspace: 'FF-Shop-2' }],
      'shopping'
    )
  );
  assert.equal(workspacePlan(spec, active, windows.slice(0, 1), 'home').focus, 101);
});

test('trial dry run stops before any file or AeroSpace mutation', async () => {
  const { switchTrial } = await import('../dist/edgeTrial.js');
  const previous = process.env.DRY_RUN;
  try {
    process.env.DRY_RUN = '1';
    await assert.rejects(switchTrial({}, 'shopping'), { message: 'Dry run' });
  } finally {
    if (previous === undefined) delete process.env.DRY_RUN;
    else process.env.DRY_RUN = previous;
  }
});

test('a queued media command cannot migrate to a newly focused player', async () => {
  const { createRequire } = await import('node:module');
  const windows = createRequire(import.meta.url)('../dist/windowCycle.js');
  const focused = windows.focused;
  windows.focused = async () => ({ id: 8, pid: 72 });
  const controls = createRequire(import.meta.url)('../dist/macControls.js');
  const { keyMap } = await import('../dist/keyMap.js');
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  const deck = new LayerDeck(new EventEmitter(), () => assert.fail('Disconnect'));
  const original = controls.runControl;
  const calls = [];
  try {
    controls.runControl = async (action, app) => {
      calls.push([action, app]);
    };
    deck.app = 'com.microsoft.edgemac';
    deck.rendered = keyMap(deck).map((k) => JSON.stringify(k));
    deck.down(2);
    deck.up(2);
    controls.media.focusChanged();
    deck.app = 'com.spotify.client';
    await deck.audio;
    assert.deepEqual(calls, []);
    assert.equal(deck.errorKey, 2);
  } finally {
    windows.focused = focused;
    controls.runControl = original;
    deck.close();
  }
});

test('Home follows its enrolled editor on the portrait display after a native fullscreen remap', async () => {
  const { workspacePlan } = await import('../dist/edgeTrial.js');
  const layout = {
    homeId: 101,
    homePid: 11,
    shopPid: 22,
    shopIds: [201, 202, 203],
    monitors: ['left', 'center', 'right']
  };
  const screens = [1, 2, 3].flatMap((i) =>
    [true, false].map((active) => ({
      workspace: active ? 'FF-Shop-' + i : String(i),
      'monitor-id': i,
      'monitor-name': layout.monitors[i - 1],
      'workspace-is-visible': active
    }))
  );
  const editor = {
    'window-id': 101,
    'app-pid': 11,
    'window-layout': 'macos_native_fullscreen',
    workspace: '3'
  };
  const task = [1, 2, 3].map((i) => ({ 'window-id': 200 + i, 'app-pid': 22, workspace: 'FF-Shop-' + i }));
  const home = workspacePlan(layout, screens, [editor, ...task], 'home');
  assert.equal(home.focus, undefined);
  assert.deepEqual(home.steps, [
    ['workspace', '2'],
    ['workspace', '3'],
    ['workspace', '1']
  ]);
  assert.throws(() => workspacePlan(layout, screens, [{ ...editor, workspace: 'other' }, ...task], 'home'));
  assert.throws(() => workspacePlan(layout, screens, [{ ...editor, 'app-pid': 33 }, ...task], 'home'));
});
