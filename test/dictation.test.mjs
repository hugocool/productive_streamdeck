import test from './testHarness.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Dictation } from '../dist/dictation.js';

test('dictation stays disabled when the local helper is missing', async () => {
  const voice = new Dictation(() => {}, '/missing/speech-helper');
  await voice.init();
  voice.start();
  assert.equal(voice.state, 'unavailable');
});

test('dictation freezes the language, handles stop and ignores stale exits after cancel', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'deck-speech-'));
  const helper = join(folder, 'fake');
  await writeFile(
    helper,
    `#!/bin/sh
if [ "$1" = "--probe" ]; then exit 0; fi
if [ "$1" != "NL" ]; then exit 1; fi
echo ready
read action
test "$action" = stop
`,
    { mode: 0o700 }
  );
  const voice = new Dictation(() => {}, helper);
  try {
    await voice.init();
    assert.equal(voice.state, 'idle');
    voice.toggleLanguage();
    voice.start();
    voice.toggleLanguage();
    assert.equal(voice.state, 'recording');
    assert.equal(voice.language, 'NL');
    voice.cancel();
    voice.start();
    assert.equal(voice.ready, false);
    for (let i = 0; i < 100 && !voice.ready; i++) await wait(10);
    assert.equal(voice.ready, true);
    assert.equal(voice.state, 'recording');
    voice.stop();
    assert.equal(voice.state, 'processing');
    assert.equal(voice.ready, false);
    for (let i = 0; i < 100 && voice.state === 'processing'; i++) await wait(10);
    assert.equal(voice.state, 'idle');
  } finally {
    voice.cancel();
    await rm(folder, { recursive: true, force: true });
  }
});

test('Talk explains failures without exposing a transcript and clears the reason on retry', async () => {
  const { keyMap } = await import('../dist/keyMap.js');
  const folder = await mkdtemp(join(tmpdir(), 'deck-voice-reasons-'));
  const helper = join(folder, 'fake');
  const voice = new Dictation(() => {}, helper);
  const label = () => keyMap({ voice, layers: { layer: 'home' }, views: { slots: [] }, app: '' })[0].label;
  try {
    for (const [code, reason] of [
      [10, 'No field'],
      [11, 'Protected'],
      [12, 'Moved'],
      [13, 'No speech'],
      [14, 'Mic error'],
      [15, 'No insert']
    ]) {
      await writeFile(helper, '#!/bin/sh\nif [ "$1" = "--probe" ]; then exit 0; fi\nexit ' + code + '\n', {
        mode: 0o700
      });
      await voice.init();
      voice.start();
      assert.equal(label(), 'Starting');
      for (let i = 0; i < 100 && voice.state === 'recording'; i++) await wait(10);
      assert.equal(voice.state, 'error');
      assert.equal(label(), reason);
    }
  } finally {
    voice.cancel();
    await rm(folder, { recursive: true, force: true });
  }
});
