import { execFile } from 'node:child_process';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { claimSwitch, switchLock } from './edgeTrial';

type WindowRef = { id: number; pid: number };
type Visible = WindowRef & { app: string; x: number; y: number };
type Snapshot = { rows: Visible[]; focus: WindowRef };
type Direction = 'nextApp' | 'nextWindow';

/** A recycled ID in another process is a different window. */
function same(a: WindowRef, b: WindowRef): boolean {
  return a.id === b.id && a.pid === b.pid;
}

/** Spatial order is stable when a raise changes z-order. For app cycling
 * choose that app's frontmost window, keeping the group order stable. */
export function cyclePlan(rows: Visible[], focus: WindowRef, action: Direction): Visible | undefined {
  const ordered = rows
    .filter((w) => w.app !== 'com.bitwarden.desktop')
    .sort((a, b) => a.x - b.x || a.y - b.y || a.id - b.id);
  const i = ordered.findIndex((w) => same(w, focus));
  if (i < 0) throw Error('Focus outside arrangement');
  if (action === 'nextWindow') return ordered.length > 1 ? ordered[(i + 1) % ordered.length] : undefined;
  const apps = Array.from(new Set(ordered.map((w) => w.app)));
  if (apps.length < 2) return undefined;
  const next = apps[(apps.indexOf(ordered[i].app) + 1) % apps.length];
  return rows.find((w) => w.app === next);
}

/** Native focus covers fullscreen windows that AeroSpace does not report as focused. */
async function native(mode: 'focused' | 'visible'): Promise<string> {
  return (await promisify(execFile)(join(__dirname, 'deck-controls'), [mode], { timeout: 1500 })).stdout;
}

/** Never fall back to a guessed focused window during a Space transition. */
async function focused(): Promise<WindowRef> {
  const data = JSON.parse(await native('focused'));
  return { id: data['window-id'], pid: data['app-pid'] };
}

/** Observe identities only, never titles or tab contents. */
export async function windowSnapshot(read = native, focusReader = focused): Promise<Snapshot> {
  const [live, focus] = await Promise.all([read('visible'), focusReader()]);
  return { rows: JSON.parse(live), focus };
}

/** Reject races rather than following focus into a different arrangement. */
export async function executeCycle(
  action: Direction,
  snapshot = windowSnapshot,
  raise = async (id: number, pid: number, source: WindowRef) => {
    await promisify(execFile)(
      join(__dirname, 'deck-controls'),
      ['raise', String(source.id), String(source.pid), String(id), String(pid)],
      { timeout: 1500 }
    );
  },
  read = focused
): Promise<boolean> {
  const before = await snapshot();
  const target = cyclePlan(before.rows, before.focus, action);
  if (!target) return false;
  const now = await snapshot();
  const confirmed = cyclePlan(now.rows, now.focus, action);
  if (
    !same(before.focus, now.focus) ||
    !confirmed ||
    !same(target, confirmed) ||
    target.app !== confirmed.app
  )
    throw Error('Arrangement changed');
  await raise(target.id, target.pid, now.focus);
  for (let i = 0; i < 6; i++) {
    await wait(55);
    const actual = await read().catch(() => undefined);
    if (actual && same(actual, target)) return true;
  }
  throw Error('Could not confirm focus');
}

/** Serialize with the scheduled-workspace checkout path. */
export async function cycle(action: Direction, execute = executeCycle): Promise<boolean> {
  if (process.env.DRY_RUN === '1') throw Error('Dry run');
  await mkdir('state', { recursive: true });
  await claimSwitch();
  try {
    return await execute(action);
  } finally {
    await unlink(switchLock);
  }
}
