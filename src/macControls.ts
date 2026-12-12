import { MediaRouter, Player } from './media';
import { profileFor } from './appProfiles';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { promisify } from 'node:util';

export type Tab = { id: string; title: string };
export type TabList = { windowId: string; tabs: Tab[]; activeId: string };

export const media = new MediaRouter();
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
const meetings = new Set(['us.zoom.xos', 'com.microsoft.teams', 'com.microsoft.teams2']);

/** Keep the displayed commands and executable command allowlist in sync. */
export function supportsControl(action: string, app: string): boolean {
  if (systemActions.has(action)) return true;
  if (meetings.has(app)) return action === 'mic' || action === 'camera';
  const profile = profileFor(app);
  if (!profile) return false;
  return (
    profile.row.some((key) => key.action === action) ||
    profile.extra?.action === action ||
    profile.home?.some((key) => key.action === action) === true
  );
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

/** Look up the active session without dispatching a transport command. */
export function playingPlayer(front: string): Promise<Player | undefined> {
  return media.playing(front, invoke);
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
    await send(helper, ['spotlight', '']);
    return;
  }
  if (['play', 'prevTrack', 'nextTrack', 'mute', 'volDown', 'volUp'].includes(action)) {
    const systemVolume = async (): Promise<string> => {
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
    };
    if (action === 'mute') return systemVolume();
    return media.control(action, expectedApp, send, systemVolume);
  }
  // Edge can ignore process-targeted synthetic key events even when macOS reports success.
  const menu =
    expectedApp === 'com.microsoft.edgemac' &&
    ['back', 'forward', 'prevTab', 'nextTab', 'find', 'newTab'].includes(action);
  await send(helper, menu ? [action, expectedApp, 'menu'] : [action, expectedApp]);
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
