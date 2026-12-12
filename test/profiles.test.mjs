import test from './testHarness.mjs';
import assert from 'node:assert/strict';
import { keyMap } from '../dist/keyMap.js';
import { runControl, supportsControl } from '../dist/macControls.js';

function board(app) {
  return { app, layers: { layer: 'app' }, voice: { state: 'idle', language: 'EN' }, views: { slots: [] } };
}

test('Dock profiles name their foreground owner and offer local actions apart from Spotlight', async () => {
  const ids = [
    'com.spotify.client',
    'com.tinyspeck.slackmacgap',
    'com.ableton.live',
    'net.whatsapp.WhatsApp',
    'com.microsoft.VSCode',
    'com.TickTick.task.mac',
    'com.openai.codex',
    'com.anthropic.claudefordesktop',
    'com.microsoft.edgemac',
    'com.cron.electron',
    'com.readdle.smartemail-Mac',
    'com.figma.Desktop',
    'com.apple.finder',
    'com.apple.iCal',
    'com.readdle.PDFExpert-Mac',
    'TeXShop',
    'com.apple.Terminal'
  ];
  for (const app of ids) {
    const keys = keyMap(board(app));
    assert.notEqual(keys[14].label, 'App', app);
    assert.equal(keys[1].action, 'search');
    assert.deepEqual(
      keys.slice(7, 9).map((k) => k.label),
      ['Next app', 'Next win']
    );
    assert.ok(keys[10] && keys[10].action !== 'search', app);
    for (const key of [keys[5], keys[6], ...keys.slice(10, 14)].filter((k) => k && k.action !== 'tabs')) {
      assert.ok(key.label.length <= 9);
      assert.ok(supportsControl(key.action, app), app);
      await runControl(key.action, app, async (_, args) => assert.equal(args[1], app));
    }
  }
});
test('inactive commands are refused and private or unknown apps have no profile', async () => {
  for (const id of ['com.bitwarden.desktop', 'unknown', '']) {
    const keys = keyMap(board(id));
    assert.equal(keys[14].label, 'App');
    assert.deepEqual(keys.slice(10, 14), [null, null, null, null]);
    if (id === 'com.bitwarden.desktop') assert.deepEqual(keys.slice(7, 9), [null, null]);
    await assert.rejects(runControl('find', id));
  }
  const slack = keyMap(board('com.tinyspeck.slackmacgap'));
  assert.equal(slack[10].label, 'Search');
  assert.equal(slack[11].label, 'Switch');
  await assert.rejects(runControl(slack[10].action, 'com.microsoft.VSCode'));
  assert.equal(keyMap(board('com.microsoft.VSCode'))[11].label, 'Commands');
});
const row = (id, app, x, pid = id) => ({ id, pid, app, x, y: 0 });
const rows = [
  row(9, 'editor', 500, 99),
  row(2, 'editor', 0, 99),
  row(3, 'chat', 700),
  row(4, 'browser', 900),
  row(5, 'browser', 950),
  row(6, 'com.bitwarden.desktop', 980)
];
test('stable order traverses individual windows or distinct apps and wraps', async () => {
  const { cyclePlan } = await import('../dist/windowCycle.js');
  assert.equal(cyclePlan(rows, rows[1], 'nextWindow').id, 9);
  assert.equal(cyclePlan(rows, rows[1], 'nextApp').id, 3);
  assert.equal(cyclePlan([...rows].reverse(), rows[0], 'nextWindow').id, 3);
  assert.equal(cyclePlan(rows, rows[3], 'nextApp').id, 9);
  assert.equal(cyclePlan(rows, rows[4], 'nextWindow').id, 2);
  assert.equal(cyclePlan(rows.slice(0, 2), rows[0], 'nextApp'), undefined);
  assert.throws(() => cyclePlan(rows, { ...rows[0], pid: 1 }, 'nextWindow'));
});
test('native window cycling needs only on-screen identities, no workspace manager', async () => {
  const { windowSnapshot, executeCycle } = await import('../dist/windowCycle.js');
  const read = async () =>
    windowSnapshot(
      async (mode) => {
        assert.equal(mode, 'visible');
        return JSON.stringify(rows);
      },
      async () => rows[1]
    );
  const calls = [];
  await executeCycle(
    'nextWindow',
    read,
    async (...args) => calls.push(args),
    async () => rows[0]
  );
  assert.deepEqual(calls, [[9, 99, rows[1]]]);
  const changed = rows.map((w) => (w.id === 9 ? { ...w, pid: 89 } : w));
  const samples = [await read(), { rows: changed, focus: rows[1] }];
  await assert.rejects(
    executeCycle(
      'nextWindow',
      async () => samples.shift(),
      async () => assert.fail('stale PID')
    )
  );
});
test('a changing foreground or a newly hidden target cancels the switch before focus', async () => {
  const { executeCycle } = await import('../dist/windowCycle.js');
  const start = { rows, focus: rows[1] };
  const calls = [];
  for (const second of [
    { rows, focus: rows[0] },
    { rows: rows.slice(1), focus: rows[1] }
  ]) {
    const snapshots = [start, second];
    await assert.rejects(
      executeCycle(
        'nextWindow',
        async () => snapshots.shift(),
        async (id) => calls.push(id)
      )
    );
  }
  assert.deepEqual(calls, []);
  assert.equal(
    await executeCycle(
      'nextWindow',
      async () => start,
      async (id) => calls.push(id),
      async () => rows[0]
    ),
    true
  );
  assert.deepEqual(calls, [9]);
});

test('the default row follows focus, preserving Edge history and changing identity even for identical Find keys', () => {
  const home = board('com.microsoft.VSCode');
  home.layers.layer = 'home';
  const code = keyMap(home);
  assert.deepEqual(
    code.slice(10, 14).map((key) => key?.label),
    ['Find', 'Commands', 'Prev tab', 'Next tab']
  );
  home.app = 'com.figma.Desktop';
  const figma = keyMap(home);
  assert.notDeepEqual(code[10], figma[10]);
  assert.equal(figma[11].label, 'Actions');
  home.app = 'com.microsoft.edgemac';
  assert.equal(keyMap(home)[10].label, 'Back');
});

test('Edge opens a new search tab by default and puts page Find behind App', () => {
  const b = board('com.microsoft.edgemac');
  const actions = () =>
    keyMap(b)
      .slice(10, 14)
      .map((k) => k.action);
  b.layers.layer = 'home';
  assert.deepEqual(actions(), ['back', 'newTab', 'prevTab', 'nextTab']);
  assert.equal(keyMap(b)[11].label, 'Search');
  b.layers.layer = 'app';
  assert.deepEqual(actions(), ['forward', 'find', 'prevTab', 'nextTab']);
  assert.equal(keyMap(b)[1].action, 'search');
  assert.equal(keyMap(b)[6].action, 'newTab');
});

test('fresh standalone installs acquire and release the cycle lock before any saved view', async () => {
  const { mkdtemp, readdir, rmdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { cycle } = await import('../dist/windowCycle.js');
  const dir = await mkdtemp(join(tmpdir(), 'deck-cycle-'));
  const initial = process.cwd();
  try {
    process.chdir(dir);
    assert.equal(await cycle('nextApp', async () => false), false);
    assert.deepEqual(await readdir('state'), []);
  } finally {
    process.chdir(initial);
    await rmdir(join(dir, 'state'));
    await rmdir(dir);
  }
});
