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

/** Run the real save and reload paths in temporary state with no access to the window manager. */
async function emptyFixture(exercise, omitIndex = -1) {
  const { createRequire } = await import('node:module');
  const api = createRequire(import.meta.url)('../dist/edgeTrial.js');
  const { mkdtemp, mkdir, writeFile, rm, readFile } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const original = readFileSync('config/trial-aerospace.toml', 'utf8');
  const cwd = process.cwd();
  const tmp = await mkdtemp(resolve(tmpdir(), 'deck-empty-'));
  const config = resolve(tmp, 'state/trial-aerospace.toml');
  const saved = { run: api.run, screens: api.screens, windows: api.windows, focusWindow: api.focusWindow };
  const { trial, live, all } = pinFixture();
  const book = new Arrangements(trial);
  book.browser = async () => {};
  book.data.pins[1] = null;
  all[0]['workspace-is-visible'] = false;
  all[3]['workspace-is-visible'] = true;
  const snapshot = { spaces: ['FF-Shop-1', '2', '3'], focus: view.focus };
  const reloads = [];
  try {
    process.chdir(tmp);
    await mkdir('state');
    await writeFile(config, original);
    api.screens = async () => structuredClone(all);
    api.windows = async () => live;
    api.focusWindow = async () => ({ 'window-id': 101, 'app-pid': 11 });
    api.run = async (...args) => {
      if (args[0] === 'config') return resolve('state/trial-aerospace.toml');
      assert.deepEqual(args, ['reload-config', '--no-gui']);
      const current = await readFile(config, 'utf8');
      reloads.push(current);
      if (reloads.length === 1) {
        const ids = JSON.parse(current.split('persistent-workspaces = ')[1].split('\n')[0]).slice(3);
        ids.forEach((workspace, i) => {
          if (i !== omitIndex) all.push({ ...screens[i], workspace, 'workspace-is-visible': false });
        });
      }
      return '';
    };
    await exercise({ book, trial, all, snapshot, reloads, original, config, readFile, api, live });
  } finally {
    Object.assign(api, saved);
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  }
}

test('empty key saves a live view, reloads its pin, switches to a new desk, and switches back', async () => {
  const { LayerDeck } = await import('../dist/layerDeck.js');
  const { EventEmitter } = await import('node:events');
  await emptyFixture(async ({ book, trial, all, api, live }) => {
    const deck = new LayerDeck(new EventEmitter(), () => assert.fail());
    deck.book = book;
    await book.refresh();
    const tap = async (i) => {
      deck.rendered = keyMap(deck).map((k) => JSON.stringify(k));
      deck.down(i);
      deck.up(i);
      for (let j = 0; j < 100 && deck.working; j++) await new Promise((r) => setTimeout(r, 10));
      assert.equal(deck.working, false);
      assert.equal(deck.errorKey, undefined);
    };
    const slots = [];
    assert.equal(typeof book.choose, 'function');
    book.choose = async (options) => {
      slots.push(options.slot);
      return { ...example, slot: options.slot, empty: options.slot === 2 };
    };
    try {
      await tap(6);
      await tap(7);
      assert.deepEqual(slots, [1, 2]);
      const saved = book.data.pins[1],
        blank = book.data.pins[2];
      assert.ok(saved && blank && saved !== blank);
      const restored = new Arrangements(trial);
      restored.browser = async () => {};
      deck.book = restored;
      await restored.load();
      assert.equal(keyMap(deck)[6].entry, saved);
      assert.equal(keyMap(deck)[7].entry, blank);
      const commands = [];
      const run = api.run;
      api.run = async (...args) => {
        if (args[0] === 'config') return run(...args);
        assert.equal(args[0], 'workspace');
        const target = all.find((s) => s.workspace === args[1]);
        for (const s of all)
          if (s['monitor-id'] === target['monitor-id']) s['workspace-is-visible'] = s === target;
        commands.push(args[1]);
      };
      await tap(7);
      assert.equal(restored.data.current, blank);
      await tap(6);
      assert.equal(restored.data.current, saved);
      assert.deepEqual(commands, [...restored.data.entries.at(-1).spaces, '2', '3', 'FF-Shop-1']);
      live.find((w) => w['window-id'] === 201)['app-pid'] = 88;
      await restored.refresh();
      assert.equal(restored.data.pins[1], null);
      assert.equal(restored.data.pins[2], blank);
    } finally {
      deck.close();
    }
  });
});

test('Start empty pins three new displays from a partial Shop view without switching and survives reload', async () => {
  await emptyFixture(async ({ book, trial, snapshot, reloads, all }) => {
    const before = structuredClone(book.data);
    await book.create({ ...example, slot: 1, empty: true }, snapshot);
    const entry = book.data.entries.at(-1);
    assert.equal(book.data.pins[1], entry.id);
    assert.equal(book.data.current, before.current);
    assert.equal(book.data.previous, before.previous);
    assert.equal(book.unlisted, true);
    assert.equal(entry.focus, undefined);
    assert.deepEqual(
      entry.spaces,
      all.slice(-3).map((s) => s.workspace)
    );
    assert.equal(reloads.length, 1);
    const reopened = new Arrangements(trial);
    reopened.browser = async () => {};
    await reopened.load();
    assert.equal(reopened.online, true);
    assert.equal(keyMap({ ...board(), book: reopened })[6].entry, entry.id);
    assert.equal(reopened.unlisted, true);
  });
});

test('Start empty refuses a missing destination and preserves existing shortcuts', async () => {
  await emptyFixture(async ({ book, snapshot, reloads }) => {
    const before = structuredClone(book.data);
    await assert.rejects(book.create({ ...example, slot: 0, empty: true }, snapshot), {
      message: 'Display mapping changed'
    });
    assert.equal(reloads.length, 2);
    assert.deepEqual(book.data, before);
  }, 1);
});

test('failed empty workspace persistence restores the profile without a workspace command', async () => {
  await emptyFixture(async ({ book, snapshot, reloads, original, config, readFile }) => {
    const before = structuredClone(book.data);
    book.persist = async () => {
      throw Error('Storage unavailable');
    };
    await assert.rejects(book.create({ ...example, empty: true }, snapshot), {
      message: 'Storage unavailable'
    });
    assert.equal(reloads.length, 2);
    assert.equal(await readFile(config, 'utf8'), original);
    assert.deepEqual(book.data, before);
  });
});

test('a shared desktop ignores native Spaces but rejects a second managed window or a replaced owner', () => {
  const { trial, live, all } = pinFixture();
  const mix = { spaces: ['FF-Shop-1', 'FF-Shop-2', '3'] };
  live.push({
    'window-id': 770,
    'app-pid': 33,
    'window-layout': 'macos_native_fullscreen',
    workspace: 'FF-Shop-2'
  });
  const plan = () => plannedView(mix, monitorNames, all, live, trial.layout);
  assert.deepEqual(
    plan(),
    ['3', 'FF-Shop-1', 'FF-Shop-2'].map((s) => ['workspace', s])
  );
  live.at(-1)['window-layout'] = 'floating';
  assert.throws(plan);
  live.pop();
  live[1]['app-pid'] = 91;
  assert.throws(plan);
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

function pinFixture() {
  const trial = {
    layout: { homeId: 101, homePid: 11, shopIds: [201, 202, 203], shopPid: 22, monitors: monitorNames },
    session: 'browser',
    windows: [1, 2, 3].map((i) => ({
      targetId: String(i),
      windowId: i,
      bounds: { left: 0, top: 0, width: 100, height: 100 }
    }))
  };
  const book = new Arrangements(trial);
  const all = [
    ...structuredClone(screens),
    ...screens.map((s) => ({
      ...s,
      workspace: 'FF-Shop-' + s.workspace,
      'workspace-is-visible': false
    }))
  ];
  const live = [
    { 'window-id': 101, 'app-pid': 11, workspace: '1' },
    ...[1, 2, 3].map((i) => ({ 'window-id': 200 + i, 'app-pid': 22, workspace: 'FF-Shop-' + i }))
  ];
  book.snapshot = async () => ({ all, live });
  book.browser = async () => {};
  const writes = [];
  book.persist = async (next) => writes.push(structuredClone(next));
  return { book, trial, all, live, writes };
}

test('an extra Edge tab unpins Shop before recall without losing Library, history or other slots', async () => {
  const { checkGroup } = await import('../dist/edgeTrial.js');
  const { book, trial, writes } = pinFixture();
  book.data = editEntry(book.data, 'other', { ...example, slot: 3 }, view);
  const before = structuredClone(book.data);
  book.browser = async () =>
    checkGroup(trial, trial.session, [...trial.windows, { windowId: 2, targetId: '4' }]);
  await book.refresh();
  assert.deepEqual(book.data, { ...before, pins: ['home', null, null, 'other'] });
  assert.deepEqual(writes, [book.data]);
  const b = { ...board(), book };
  assert.equal(keyMap(b)[6].action, 'emptyPin');
  assert.equal(keyMap(b)[3], null);
  b.layers.down(9, 0);
  assert.equal(keyMap(b)[1].action, 'emptyPin');
  book.library = true;
  assert.equal(keyMap(b)[1].entry, 'shop');
  assert.equal(keyMap(b)[1].dim, true);
  let switched = false;
  book.checkout = async () => {
    switched = true;
  };
  await assert.rejects(book.recall('shop'));
  assert.equal(switched, false);
  book.browser = async () => {};
  await book.refresh();
  assert.equal(book.data.pins[1], null);
  assert.equal(keyMap(b)[1].dim, false);
  assert.equal(writes.length, 1);
});

test('missing workspace unpins only that target, including when it was the last pin', async () => {
  const { book, writes } = pinFixture();
  book.data = editEntry(book.data, 'gone', example, { spaces: ['gone1', 'gone2', 'gone3'] });
  book.data.pins = [null, null, 'gone', null];
  await book.refresh();
  assert.deepEqual(book.data.pins, [null, null, null, null]);
  assert.equal(book.data.entries.length, 3);
  assert.equal(writes.length, 1);
});

test('temporary failures hide unavailable keys and preserve pin choices', async () => {
  const { book, writes, all } = pinFixture();
  const b = { ...board(), book };
  book.browser = async () => {
    throw Error('Disconnected');
  };
  await book.refresh();
  assert.equal(keyMap(b)[5]?.entry, 'home');
  assert.equal(keyMap(b)[6], null);
  book.browser = async () => {};
  await book.refresh();
  assert.equal(keyMap(b)[6]?.entry, 'shop');
  all[0]['monitor-name'] = 'another monitor';
  await book.refresh();
  assert.equal(keyMap(b)[5], null);
  book.snapshot = async () => {
    throw Error('Manager offline');
  };
  await book.refresh();
  assert.equal(book.online, false);
  assert.deepEqual(book.data.pins, start().pins);
  assert.equal(writes.length, 0);
});

test('a late membership change drops the pin and leaves the original failure visible', async () => {
  const { book, writes, live } = pinFixture();
  book.checkout = async () => {
    live.pop();
    throw Error('Did not settle');
  };
  await assert.rejects(book.recall('shop'), { message: 'Did not settle' });
  assert.equal(book.data.pins[1], null);
  assert.equal(writes.length, 1);
  assert.equal(book.data.current, 'home');
});

test('a transient command failure hides the shortcut until checked again, without losing its slot', async () => {
  const { book, writes } = pinFixture();
  book.checkout = async () => {
    throw Error('Timeout');
  };
  await assert.rejects(book.recall('shop'));
  assert.equal(book.unavailable.has('shop'), true);
  assert.equal(book.data.pins[1], 'shop');
  await book.refresh();
  assert.equal(book.unavailable.has('shop'), false);
  assert.equal(writes.length, 0);
});

test('partial manager startup cannot erase slots even when all screens are known', async () => {
  const { book, all, writes } = pinFixture();
  for (const live of [[], null, [{}]]) {
    book.snapshot = async () => ({ all, live });
    await book.refresh();
    assert.equal(book.online, false);
    assert.deepEqual(book.data.pins, start().pins);
  }
  assert.equal(writes.length, 0);
});

test('Home recall is independent of the browser and mixed views can still return safely', async () => {
  const { book, all } = pinFixture();
  all[1]['workspace-is-visible'] = false;
  all[4]['workspace-is-visible'] = true;
  let probes = 0;
  book.browser = async () => {
    probes++;
  };
  const calls = [];
  book.checkout = async (id) => calls.push(id);
  await book.recall('home');
  assert.deepEqual(calls, ['home']);
  assert.equal(probes, 0);
});

test('a copy of blocked Shop cannot displace a working shortcut', async () => {
  const { book, writes } = pinFixture();
  book.unavailable.add('shop');
  const original = book.data.entries[1];
  await assert.rejects(book.save(editEntry(book.data, 'copy', { ...example, slot: 0 }, original)));
  assert.equal(writes.length, 0);
  assert.equal(book.data.pins[0], 'home');
});

test('browser recheck needs no manager query and unpins Shop aliases without affecting Home', async () => {
  const { book, trial } = pinFixture();
  const { checkGroup } = await import('../dist/edgeTrial.js');
  book.data = editEntry(book.data, 'copy', example, book.data.entries[1]);
  await book.refresh();
  book.snapshot = () => assert.fail('background manager query');
  book.browser = async () => checkGroup(trial, trial.session, trial.windows.slice(1));
  await book.checkBrowserPins();
  assert.deepEqual(book.data.pins, ['home', null, null, null]);
  assert.equal(book.data.entries.length, 3);
});
