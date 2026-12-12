import test from './testHarness.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { supportsControl, runControl, watchFrontApp } from '../dist/macControls.js';

test('global actions work everywhere, app shortcuts require a known app', async () => {
  for (const action of ['search', 'play', 'volDown', 'volUp', 'mute', 'prevTrack', 'nextTrack']) {
    assert.equal(supportsControl(action, ''), true);
  }
  assert.equal(supportsControl('nextTab', 'com.microsoft.edgemac'), true);
  assert.equal(supportsControl('prevTab', 'com.microsoft.VSCodeInsiders'), true);
  assert.equal(supportsControl('newTab', 'com.microsoft.VSCodeInsiders'), false);
  assert.equal(supportsControl('camera', 'us.zoom.xos'), true);
  assert.equal(supportsControl('mic', 'com.microsoft.teams2'), true);
  assert.equal(supportsControl('mic', 'com.microsoft.edgemac'), false);
  await assert.rejects(runControl('nextTab', 'some.other.app'), { message: 'Unsupported app control' });
  await assert.rejects(runControl('close', 'com.microsoft.edgemac'), { message: 'Unsupported app control' });
});

function browserFixture() {
  const script = readFileSync(new URL('../native/controls/edge.js', import.meta.url), 'utf8');
  const app = { bundleIdentifier: 'com.microsoft.edgemac', processIdentifier: 412 };
  const page = {
    id: () => '81',
    activeTab: { id: () => '31' },
    tabs: {
      id: () => ['31', '32'],
      title: () => ['One "quoted" title\nline two', 'Other']
    }
  };
  const windows = [page];
  windows.byId = (id) => windows.find((w) => w.id() === id);
  const sandbox = {
    ObjC: { import() {}, unwrap: (v) => v },
    $: { NSWorkspace: { sharedWorkspace: { frontmostApplication: app } } },
    Application(pid) {
      assert.equal(pid, app.processIdentifier);
      return { windows };
    }
  };
  runInNewContext(script, sandbox);
  return { app, page, run: sandbox.run };
}

test('Edge picker retains opaque titles and resolves by identity after a reorder', () => {
  const { page, run } = browserFixture();
  const view = JSON.parse(run([]));
  assert.equal(view.activeId, '31');
  assert.equal(view.tabs[0].title, 'One "quoted" title\nline two');
  page.tabs.id = () => ['32', '31'];
  run([view.windowId, '32']);
  assert.equal(page.activeTabIndex, 1);
});

test('Edge selector refuses closed tabs, other windows, other processes and focus loss', () => {
  const { app, page, run } = browserFixture();
  const { windowId } = JSON.parse(run([]));
  assert.throws(() => run([windowId, '99']));
  page.id = () => '82';
  assert.throws(() => run([windowId, '32']));
  page.id = () => '81';
  app.processIdentifier++;
  assert.throws(() => run([windowId, '32']));
  app.processIdentifier--;
  page.tabs.id = () => {
    app.bundleIdentifier = 'other';
    return ['31', '32'];
  };
  assert.throws(() => run([windowId, '32']));
  assert.equal(page.activeTabIndex, undefined);
});

test('watcher delivers whole foreground identities and stops on cleanup', () => {
  const events = [];
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.kill = () => child.emit('close');
  const stop = watchFrontApp(
    (app) => events.push(app),
    () => child
  );
  child.stdout.write('com.micro');
  child.stdout.write('soft.edgemac\nus.zoom.xos\n');
  stop();
  child.stdout.write('com.apple.Safari\n');
  assert.deepEqual(events, ['com.microsoft.edgemac', 'us.zoom.xos']);
});

test('Spotlight requires verified search focus and volume keeps its independent route', async () => {
  const calls = [];
  const invoke = async (file, args) => {
    calls.push([file, ...args]);
    return '';
  };
  await runControl('search', 'com.microsoft.VSCode', invoke);
  const [helper, ...args] = calls.shift();
  assert.equal(helper, new URL('../dist/deck-controls', import.meta.url).pathname);
  assert.deepEqual(args, ['spotlight', '']);
  await assert.rejects(
    runControl('search', '', async () => {
      throw Error('Focus unavailable');
    }),
    { message: 'Focus unavailable' }
  );
  for (const action of ['volDown', 'volUp', 'mute']) {
    await runControl(action, '', async (file, args) => {
      if (args[0] === 'get') return 'null';
      if (args[0] === '-l') return '[]';
      return invoke(file, args);
    });
    assert.equal(calls.shift()[0], '/usr/bin/osascript');
  }
});

test('Edge navigation uses only the native menu route and never retries a rejected action as a keystroke', async () => {
  for (const action of ['back', 'forward', 'find', 'prevTab', 'nextTab', 'newTab']) {
    const calls = [];
    await assert.rejects(
      runControl(action, 'com.microsoft.edgemac', async (_, args) => {
        calls.push(args);
        throw Error('Unavailable menu item');
      })
    );
    assert.deepEqual(calls, [[action, 'com.microsoft.edgemac', 'menu']]);
  }
  await runControl('find', 'com.microsoft.VSCode', async (_, args) => {
    assert.deepEqual(args, ['find', 'com.microsoft.VSCode']);
  });
});

test('Spotlight and Find keep separate routes when a player exists', async () => {
  const calls = [];
  const send = async (file, args) => {
    calls.push(args);
    return '';
  };
  await runControl('find', 'com.microsoft.edgemac', send);
  await runControl('search', 'com.microsoft.edgemac', send);
  assert.deepEqual(calls, [
    ['find', 'com.microsoft.edgemac', 'menu'],
    ['spotlight', '']
  ]);
});

test('Spotify transport and volume address the running PID only, never falling back on failure', async () => {
  for (const action of ['play', 'prevTrack', 'nextTrack', 'volUp', 'volDown']) {
    const calls = [];
    const send = async (file, args) => {
      if (args[0] === 'get') return 'null';
      if (args.length === 3 && args[0] === '-l')
        return JSON.stringify([{ id: 'com.spotify.client', pid: 42, playing: true }]);
      calls.push(args.slice(3));
      throw Error('player gone');
    };
    await assert.rejects(runControl(action, '', send), { message: 'player gone' });
    assert.deepEqual(calls, [['com.spotify.client', '42', action]]);
  }
});

test('the installed player script changes only the requested running player', () => {
  const script = readFileSync(new URL('../native/controls/player.js', import.meta.url), 'utf8');
  const calls = [];
  const app = {
    playerState: () => 'playing',
    soundVolume: () => 20,
    playpause: () => calls.push('play'),
    previousTrack: () => calls.push('prev'),
    nextTrack: () => calls.push('next')
  };
  let level = 20;
  Object.defineProperty(app, 'soundVolume', { get: () => () => level, set: (value) => (level = value) });
  const sandbox = {
    ObjC: { import() {} },
    $: {
      NSRunningApplication: {
        runningApplicationsWithBundleIdentifier: (id) => ({
          count: id === 'com.spotify.client' ? '1' : '0',
          firstObject: { processIdentifier: 42 }
        })
      }
    },
    Application: () => app,
    delay() {}
  };
  runInNewContext(script, sandbox);
  const target = ['com.spotify.client', '42'];
  assert.equal(JSON.parse(sandbox.run([]))[0].playing, true);
  assert.throws(() => sandbox.run(['com.spotify.client', '88', 'play']));
  for (const action of ['play', 'prevTrack', 'nextTrack']) sandbox.run([...target, action]);
  assert.deepEqual(calls, ['play', 'prev', 'next']);
  assert.equal(sandbox.run([...target, 'volDown']), '17%');
  assert.equal(sandbox.run([...target, 'volUp']), '20%');
});
