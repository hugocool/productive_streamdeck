import test from './testHarness.mjs';
import assert from 'node:assert/strict';
const spotify = { id: 'com.spotify.client', pid: 42, playing: true };
const edge = { id: 'com.microsoft.edgemac', pid: 51, playing: true, commands: [0, 1, 2, 4, 5] };
const idle = { ...edge, playing: false };

test('Spotify plus video uses focus, then last controlled, then system player', async () => {
  const { selectPlayer } = await import('../dist/media.js');
  const rows = [edge, spotify];
  assert.equal(selectPlayer(rows, edge.id, spotify, edge).id, edge.id);
  assert.equal(selectPlayer(rows, spotify.id, edge, edge).id, spotify.id);
  assert.equal(selectPlayer(rows, 'editor', spotify, edge).id, spotify.id);
  assert.equal(selectPlayer(rows, 'editor', undefined, edge).id, edge.id);
  assert.equal(selectPlayer([idle, spotify], edge.id, undefined, idle).id, spotify.id);
  assert.equal(selectPlayer([idle, spotify], edge.id, idle, idle, idle).id, edge.id);
  assert.equal(selectPlayer([idle, spotify], 'editor', idle, idle).id, spotify.id);
  assert.equal(selectPlayer([], edge.id, edge, undefined), undefined);
});

test('transport never falls through to another player after a focus or capability mismatch', async () => {
  const { mediaAction } = await import('../dist/media.js');
  const calls = [];
  const send = async (...args) => {
    calls.push(args);
    return '';
  };
  await assert.rejects(mediaAction('play', edge, async () => spotify, send));
  await assert.rejects(mediaAction('prevTrack', edge, async () => ({ ...edge, commands: [2] }), send));
  await assert.rejects(mediaAction('nextTrack', edge, async () => ({ ...edge, pid: 91 }), send));
  assert.deepEqual(calls, []);
  await mediaAction('nextTrack', edge, async () => edge, send);
  assert.equal(calls[0][1][0], 'next-track');
});

test('YouTube pause, Mac volume, resume and explicit Spotify focus follow the same route', async () => {
  const { MediaRouter } = await import('../dist/media.js');
  const m = new MediaRouter();
  let playing = true;
  const calls = [];
  const send = async (path, args) => {
    if (args[0] === 'get') {
      const session = {
        processIdentifier: 51,
        bundleIdentifier: edge.id,
        playing,
        supportedCommands: [{ enabled: true, id: 2 }]
      };
      return JSON.stringify(args.length === 3 ? session : [session]);
    }
    if (args[0] === '-l' && args.length === 3) return JSON.stringify([spotify]);
    if (args[0] === 'toggle-play-pause') {
      playing = !playing;
      calls.push('browser');
      return '';
    }
    calls.push(args[3]);
    return 'sent';
  };
  const mac = async () => {
    calls.push('Mac');
    return '24%';
  };
  await m.control('play', edge.id, send, mac);
  assert.equal(playing, false);
  assert.equal(await m.control('volDown', edge.id, send, mac), 'Mac 24%');
  await m.control('play', edge.id, send, mac);
  await m.control('play', spotify.id, send, mac);
  assert.deepEqual(calls, ['browser', 'Mac', 'browser', spotify.id]);
});

test('leaving a paused browser clears its resume priority and cancels in-flight media discovery', async () => {
  const { MediaRouter } = await import('../dist/media.js');
  const m = new MediaRouter();
  let playing = true;
  const calls = [];
  const send = async (path, args) => {
    if (args[0] === 'get') {
      const session = {
        processIdentifier: 51,
        bundleIdentifier: edge.id,
        playing,
        supportedCommands: [{ enabled: true, id: 2 }]
      };
      return JSON.stringify(args.length === 3 ? session : [session]);
    }
    if (args[0] === '-l' && args.length === 3) return JSON.stringify([spotify]);
    if (args[0] === 'toggle-play-pause') {
      playing = false;
      calls.push('browser');
      return '';
    }
    calls.push(args[3]);
    return '18%';
  };
  const mac = async () => {
    calls.push('Mac');
    return '24%';
  };
  await m.control('play', edge.id, send, mac);
  m.focusChanged();
  m.focusChanged();
  await m.control('volDown', edge.id, send, mac);
  const pending = m.control('nextTrack', edge.id, send, mac);
  m.focusChanged();
  await assert.rejects(pending);
  assert.deepEqual(calls, ['browser', spotify.id]);
});
