import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { promisify } from 'node:util';

export type Tab = { id: string; title: string };
export type TabList = { windowId: string; tabs: Tab[]; activeId: string };

const execute = promisify(execFile);
const helper = join(__dirname, 'deck-controls');
const edgeScript = join(__dirname, '..', 'native', 'controls', 'edge.js');
const systemActions = new Set([
  'search',
  'dim',
  'bright',
  'sleep',
  'play',
  'volDown',
  'volUp',
  'mute',
  'prevTrack',
  'nextTrack'
]);
const browsers = new Set(['com.microsoft.edgemac', 'com.google.Chrome', 'com.apple.Safari']);
const editors = new Set(['com.microsoft.VSCode', 'com.microsoft.VSCodeInsiders']);
const meetings = new Set(['us.zoom.xos', 'com.microsoft.teams', 'com.microsoft.teams2']);

/** Keep the displayed commands and executable command allowlist in sync. */
export function supportsControl(action: string, app: string): boolean {
  if (systemActions.has(action)) return true;
  if (meetings.has(app)) return action === 'mic' || action === 'camera';
  if (browsers.has(app)) return ['back', 'forward', 'newTab', 'find', 'prevTab', 'nextTab'].includes(action);
  return editors.has(app) && ['prevTab', 'nextTab', 'find'].includes(action);
}

/** Avoid logging command arguments, browser responses or Apple Event errors. */
async function invoke(file: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execute(file, args, { timeout: 5000, maxBuffer: 2 * 1024 * 1024 });
    return stdout.trim();
  } catch {
    throw new Error('Mac control unavailable. Check focus and macOS permissions.');
  }
}

/** Query NSWorkspace without activating any app or enumerating windows. */
export async function frontApp(): Promise<string> {
  return invoke(helper, ['front']);
}

/**
 * The native process emits an initial snapshot and one bundle identifier per
 * activation. Invalidate the app row while recovering a lost subscription.
 */
export function watchFrontApp(
  onFocus: (id: string) => void,
  launch = () => spawn(helper, ['watch'], { stdio: ['ignore', 'pipe', 'ignore'] })
): () => void {
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let stopChild: () => void;
  function connect(): void {
    const child = launch();
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (id) => {
      if (!stopped) onFocus(id);
    });
    // Node always emits close after a spawn error as well as a normal exit.
    child.on('error', () => lines.close());
    child.once('close', () => {
      if (stopped) return;
      onFocus('');
      retry = setTimeout(connect, 2000);
    });
    stopChild = () => {
      lines.close();
      child.kill();
    };
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    stopChild();
  };
}

/** The native helper verifies foreground ownership immediately before posting. */
export async function runControl(action: string, expectedApp: string, send = invoke): Promise<string | void> {
  if (!supportsControl(action, expectedApp)) throw new Error('Unsupported app control');
  if (action === 'sleep') {
    await send('/usr/bin/pmset', ['sleepnow']);
    return;
  }
  if (action === 'search') {
    await send('/usr/bin/open', ['-b', 'com.apple.Spotlight']);
    return;
  }
  if (action === 'play' || action === 'prevTrack' || action === 'nextTrack') {
    const command = { play: 'playpause', prevTrack: 'previous track', nextTrack: 'next track' }[action];
    // Only address an already running player. Never launch it from another key.
    const result = await send('/usr/bin/osascript', [
      '-e',
      'if application id "com.spotify.client" is running then\n' +
        '  tell application id "com.spotify.client" to ' +
        command +
        '\n' +
        '  return "sent"\nend if'
    ]);
    if (result === 'sent') return;
  }
  if (action === 'volDown' || action === 'volUp' || action === 'mute') {
    const script =
      action === 'mute'
        ? 'set volume output muted (not (output muted of (get volume settings)))'
        : 'set level to (output volume of (get volume settings)) ' +
          (action === 'volDown' ? '- 5' : '+ 5') +
          '\nif level < 0 then set level to 0\nif level > 100 then set level to 100\nset volume output volume level';
    return send('/usr/bin/osascript', [
      '-e',
      script +
        '\nif output muted of (get volume settings) then return "Muted"\nreturn (output volume of (get volume settings) as text) & "%"'
    ]);
  }
  await send(helper, [action, expectedApp]);
}

/** Read one snapshot on explicit picker entry. Never request tab URLs. */
export async function readTabs(): Promise<TabList> {
  const result = await invoke('/usr/bin/osascript', ['-l', 'JavaScript', edgeScript]);
  let view: TabList;
  try {
    view = JSON.parse(result);
  } catch {
    throw new Error('Invalid Edge response');
  }
  if (
    !view ||
    typeof view.windowId !== 'string' ||
    typeof view.activeId !== 'string' ||
    !Array.isArray(view.tabs) ||
    view.tabs.some((tab) => !tab || typeof tab.id !== 'string' || typeof tab.title !== 'string') ||
    !view.tabs.some((tab) => tab.id === view.activeId)
  ) {
    throw new Error('Invalid Edge snapshot');
  }
  return view;
}

/** Pass stable IDs as arguments. The script rechecks the front window and tab. */
export async function chooseTab(windowId: string, id: string): Promise<void> {
  if (!windowId || !id) throw new Error('Missing Edge target');
  await invoke('/usr/bin/osascript', ['-l', 'JavaScript', edgeScript, windowId, id]);
}
