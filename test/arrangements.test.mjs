import test from './testHarness.mjs';
import assert from 'node:assert/strict';
import { Layers } from '../dist/core/layers.js';
import { keyMap } from '../dist/keyMap.js';
import { readFileSync } from 'node:fs';
import {
  Arrangements,
  initialBook,
  editEntry,
  markCurrent,
  plannedView,
  addSpaces,
  upcoming
} from '../dist/arrangements.js';

const monitorNames = ['left', 'center', 'right'];
const screens = [1, 2, 3].map((i) => ({
  'monitor-id': i,
  'monitor-name': monitorNames[i - 1],
  'workspace-is-visible': true,
  workspace: String(i)
}));
const start = () =>
  initialBook({ homeId: 101, homePid: 11, shopIds: [201, 202, 203], shopPid: 22, monitors: monitorNames });
const example = { name: 'Planning', icon: 'calendar', slot: 2, empty: false };
const view = { spaces: ['1', '2', '3'], focus: { id: 444, pid: 456 } };
const board = () => ({
  layers: new Layers(),
  app: 'com.microsoft.VSCode',
  views: { slots: [], online: true },
  voice: { state: 'idle', language: 'EN' },
  page: 0,
  book: { data: start(), schedule: [], page: 0, library: false }
});

test('rename and replace only change shortcuts, preserving displaced and unpinned arrangements', () => {
  const home = start();
  const added = editEntry(home, 'a', example, view);
  const moved = editEntry(added, 'a', { ...example, slot: 0, name: 'Plan' });
  assert.deepEqual(moved.pins, ['a', 'shop', null, null]);
  assert.equal(moved.entries.find((e) => e.id === 'home').focus.id, 101);
  assert.deepEqual(editEntry(moved, 'a', { ...example, slot: -1 }).pins, [null, 'shop', null, null]);
  assert.deepEqual(home.pins, ['home', 'shop', null, null]);
  assert.throws(() => editEntry(home, 'a', { ...example, slot: 6 }, view));
  assert.throws(() => editEntry(home, 'a', { ...example, icon: 'bogus' }, view));
});
test('Previous toggles the last distinct pair and ignores repeated recall', () => {
  const a = markCurrent(start(), 'shop');
  const b = markCurrent(a, 'shop');
  assert.equal(b.previous, 'home');
  const c = markCurrent(b, b.previous);
  assert.equal(c.current, 'home');
  assert.equal(c.previous, 'shop');
});
test('recall pins exact monitor identities, never moves windows, and skips stale focus', () => {
  assert.deepEqual(
    plannedView(view, monitorNames, screens, [{ 'window-id': 444, 'app-pid': 456, workspace: '2' }]),
    [
      ['workspace', '1'],
      ['workspace', '3'],
      ['workspace', '2'],
      ['focus', '--window-id', '444']
    ]
  );
  assert.equal(plannedView(view, monitorNames, screens, []).length, 3);
  assert.throws(() => plannedView(view, monitorNames.slice().reverse(), screens, []));
  assert.throws(() => plannedView(view, monitorNames, screens.slice(1), []));
});
test('empty profiles use only generated workspace IDs and keep Home and Shop pinned', () => {
  const base = readFileSync('config/trial-aerospace.toml', 'utf8');
  const next = addSpaces(base, ['FF-abc-1', 'FF-abc-2', 'FF-abc-3']);
  assert.ok(next.includes('"FF-abc-3" = 3'));
  assert.ok(next.includes('"FF-Shop-2" = 2'));
  assert.ok(next.includes('run = "layout floating"'));
  assert.throws(() => addSpaces('invalid', view.spaces));
});
test('Work occupies all 15 keys and the library exposes unpinned entries', () => {
  const b = board();
  assert.equal(keyMap(b)[5].entry, 'home');
  assert.equal(keyMap(b)[3].action, 'previous');
  b.layers.down(9, 0);
  b.layers.up(9, 100);
  let k = keyMap(b);
  assert.equal(k[0].entry, 'home');
  assert.equal(k[4].action, 'create');
  assert.equal(k[9].label, 'Return');
  assert.equal(k[10].action, 'previous');
  assert.equal(k[14].action, 'library');
  assert.equal(
    k.some((x) => x?.action === 'dictate'),
    false
  );
  b.book.data = editEntry(b.book.data, 'abc', { ...example, slot: -1 }, view);
  b.book.library = true;
  assert.ok(keyMap(b).some((x) => x?.entry === 'abc'));
});
test('only fresh upcoming placeholders show, and no placeholder can accept a handoff', () => {
  const now = 10000000;
  const slot = { id: 'event', start: now + 50, end: now + 1000, trial: true, label: 'Shop' };
  assert.deepEqual(upcoming({ updated: now, items: [slot] }, now), [slot]);
  assert.deepEqual(upcoming({ updated: 1, items: [slot] }, now), []);
  assert.deepEqual(upcoming({ updated: now, items: [slot] }, now + 1000), []);
  const b = board();
  b.book.schedule = [slot];
  b.layers.down(9, 0);
  assert.equal(keyMap(b)[5].action, 'previewBlock');
  b.pending = 'token';
  assert.equal(keyMap(b)[12].action, 'accept');
});

test('mixed Shop views cannot bypass membership guards', () => {
  const mixed = { spaces: ['FF-Shop-1', '2', '3'] };
  const changed = screens.map((s, i) => ({ ...s, workspace: mixed.spaces[i] }));
  assert.throws(() => plannedView(mixed, monitorNames, changed, []));
  assert.throws(() => editEntry(start(), 'mixed', example, mixed));
});
test('Work captures corner keys, a hold edits without recall, and Return restores normal modifiers', async () => {
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  const deck = new LayerDeck(new EventEmitter(), () => assert.fail());
  deck.book = board().book;
  deck.book.refresh = async () => {};
  const events = [];
  deck.press = async (key) => events.push(key.action);
  const tap = async (i) => {
    deck.rendered = keyMap(deck).map((k) => JSON.stringify(k));
    deck.down(i);
    deck.up(i);
    await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    await tap(9);
    await tap(4);
    await tap(14);
    await tap(1);
    assert.equal(deck.layers.layer, 'work');
    deck.down(0);
    await new Promise((r) => setTimeout(r, 710));
    deck.up(0);
    deck.down(2);
    await new Promise((r) => setTimeout(r, 710));
    deck.up(2);
    assert.deepEqual(events, ['create', 'library', 'arrangement', 'editEntry', 'pinHere']);
    await tap(9);
    await tap(4);
    assert.equal(deck.layers.layer, 'system');
  } finally {
    deck.close();
  }
});

test('a pending handoff identifies its scheduled key, including past the first page', () => {
  const b = board();
  b.layers.down(9, 0);
  b.book.schedule = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    label: 'Work',
    start: 100000 * i,
    end: 100000 * i + 30000
  }));
  b.pending = 'token';
  b.pendingId = '5';
  const keys = keyMap(b);
  assert.equal(keys[5].entry, '5');
  assert.equal(keys[5].offered, true);
  assert.equal(keys[12].token, 'token');
  b.pendingId = 'missing';
  assert.equal(
    keyMap(b).some((k) => k?.action === 'accept'),
    false
  );
});

test('Home already visible never forces focus back to the original editor', async () => {
  const { workspacePlan } = await import('../dist/edgeTrial.js');
  const layout = { homeId: 101, homePid: 11, shopIds: [201, 202, 203], shopPid: 22, monitors: monitorNames };
  const live = [
    { 'window-id': 101, 'app-pid': 11, workspace: '1', 'window-layout': 'macos_native_fullscreen' }
  ];
  const other = screens.map((s) => ({
    ...s,
    workspace: 'FF-Shop-' + s.workspace,
    'workspace-is-visible': false
  }));
  assert.deepEqual(workspacePlan(layout, [...screens, ...other], live, 'home').steps, []);
  const switched = [...screens, ...other].map((s) => ({
    ...s,
    'workspace-is-visible': !s['workspace-is-visible']
  }));
  const back = workspacePlan(layout, switched, live, 'home');
  assert.equal(
    back.steps.some((step) => step[0] === 'focus'),
    false
  );
  assert.equal(back.focus, undefined);
  assert.ok(
    plannedView({ ...view, focus: { id: 101, pid: 11 } }, monitorNames, switched, live).every(
      (step) => step[0] !== 'focus'
    )
  );
});

test('calendar refresh is independent of the window manager', async () => {
  const book = new Arrangements({
    layout: { homeId: 101, homePid: 11, shopIds: [201, 202, 203], shopPid: 22, monitors: monitorNames }
  });
  book.refresh = () => assert.fail('workspace refresh');
  await book.refreshSchedule();
  assert.equal(book.online, false);
});

test('Previous resolves after a manual switch and cannot recall through an offline manager', async () => {
  const book = new Arrangements({
    layout: { homeId: 101, homePid: 11, shopIds: [201, 202, 203], shopPid: 22, monitors: monitorNames }
  });
  const calls = [];
  book.refresh = async () => {
    book.online = true;
    book.data = markCurrent(book.data, 'shop');
  };
  book.checkout = async (id) => calls.push(id);
  await book.recall();
  assert.deepEqual(calls, ['home']);
  await book.recall('shop');
  assert.deepEqual(calls, ['home']);
  book.refresh = async () => {
    book.online = false;
  };
  await assert.rejects(book.recall('home'));
  assert.deepEqual(calls, ['home']);
});

test('offline workspace keys never imply that Home, Shop or Stash can switch, while ordinary controls remain', () => {
  const b = board();
  b.book.online = false;
  b.pending = 'abc';
  const home = keyMap(b);
  assert.equal(home[0].action, 'dictate');
  assert.equal(home[2].action, 'play');
  assert.equal(home[3], null);
  assert.equal(home[5], null);
  assert.equal(home[6], null);
  assert.equal(home[9].label, 'Work off');
  b.layers.down(9, 0);
  const work = keyMap(b);
  assert.equal(work[9].label, 'Return');
  assert.deepEqual(
    work.filter(Boolean).map((k) => k.action),
    ['work', 'stay', 'remind']
  );
  b.layers.up(9, 700);
  b.layers.down(14, 800);
  assert.equal(keyMap(b)[8].action, 'nextWindow');
});
