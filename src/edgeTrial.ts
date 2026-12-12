import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { RealRunner } from './adapters/aerospaceRunner';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { readlink, symlink, unlink, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

type Target = { targetId: string; windowId: number };
export type Layout = {
  homeId: number;
  homePid: number;
  shopPid: number;
  shopIds: number[];
  monitors: string[];
};
export type Screen = {
  'monitor-id': number;
  'monitor-name': string;
  'workspace-is-visible': boolean;
  workspace: string;
};
export type WindowInfo = {
  'window-layout'?: string;
  'window-id': number;
  'app-pid': number;
  workspace: string;
};
export type Trial = {
  layout: Layout;
  eventId?: string;
  session: string;
  windows: (Target & { bounds: { left: number; top: number; width: number; height: number } })[];
};

const endpoint = 'http://127.0.0.1:9333/json/version';

/** Only positive browser identity or membership evidence invalidates a saved pin. */
export class ChangedBrowser extends Error {}

/** Another checkout owns the lock. The destination itself may still be healthy. */
export class SwitchBusy extends Error {}

/** A saved group is valid for one browser session and three exclusive windows. */
export function checkGroup(trial: Trial, session: string, pages: Target[]): void {
  if (
    typeof trial.session !== 'string' ||
    !trial.session ||
    trial.session !== session ||
    !Array.isArray(trial.windows) ||
    new Set(trial.windows.map((w) => w.targetId)).size !== 3 ||
    trial.windows.length !== 3 ||
    new Set(trial.windows.map((w) => w.windowId)).size !== 3
  )
    throw Error('Expired trial');
  for (const entry of trial.windows) {
    const b = entry.bounds;
    if (
      !Number.isSafeInteger(entry.windowId) ||
      typeof entry.targetId !== 'string' ||
      !entry.targetId ||
      !b ||
      ![b.left, b.top, b.width, b.height].every(Number.isSafeInteger) ||
      b.width <= 0 ||
      b.height <= 0 ||
      Object.keys(b).length !== 4
    )
      throw Error('Invalid trial geometry');
    const members = pages.filter((p) => p.windowId === entry.windowId);
    if (members.length !== 1 || members[0].targetId !== entry.targetId)
      throw new ChangedBrowser('Trial membership changed');
  }
}

/** Only an absent file opts back into general workspace controls. */
export async function loadTrial(): Promise<Trial | 'invalid' | undefined> {
  try {
    const data: Trial = JSON.parse(await readFile('state/edge-trial.json', 'utf8'));
    checkGroup(data, data.session, data.windows);
    const m = data.layout;
    if (
      m.monitors.length !== 3 ||
      new Set(m.monitors).size !== 3 ||
      m.shopIds.length !== 3 ||
      new Set([m.homeId, ...m.shopIds]).size !== 4 ||
      ![m.homeId, m.homePid, m.shopPid, ...m.shopIds].every((x) => Number.isSafeInteger(x) && x > 0)
    )
      throw Error('Missing layout');
    return data;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'invalid';
  }
}

/** Connect to the explicitly enrolled local browser. Commands never address a focused or guessed window. */
export async function verifyBrowser(trial: Trial, timeout = 15000): Promise<void> {
  const response = await fetch(endpoint, {
    redirect: 'error',
    signal: AbortSignal.timeout(Math.min(timeout, 1500))
  });
  const version = (await response.json()) as { webSocketDebuggerUrl: string };
  const url = new URL(version.webSocketDebuggerUrl);
  if (url.origin !== 'ws://127.0.0.1:9333' || url.pathname !== trial.session)
    throw new ChangedBrowser('Different session');
  const ws = new WebSocket(url);
  let sequence = 0;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void }>();
  let stopped = false;
  const fail = () => {
    stopped = true;
    for (const request of pending.values()) request.reject(Error('Browser disconnected'));
    pending.clear();
  };
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error('Edge rejected action'));
    else request.resolve(message.result);
  };
  function call(method: string, params: object): Promise<any> {
    return new Promise((resolve, reject) => {
      if (stopped || ws.readyState !== WebSocket.OPEN) throw Error('Edge disconnected');
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function verify(): Promise<void> {
    const result = await call('Target.getTargets', { filter: [{ type: 'page' }] });
    const pages = await Promise.all(
      result.targetInfos.map(async (target: { targetId: string }) => {
        const { targetId } = target;
        const { windowId } = await call('Browser.getWindowForTarget', { targetId });
        return { targetId, windowId };
      })
    );
    checkGroup(trial, url.pathname, pages);
  }
  const timer = setTimeout(() => {
    fail();
    ws.close();
  }, timeout);
  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onclose = ws.onerror = () => {
        fail();
        reject(Error('Edge unavailable'));
      };
    });
    await verify();
  } finally {
    clearTimeout(timer);
    ws.close();
  }
}

const order = [2, 3, 1];
const name = (id: number, shop: boolean): string => (shop ? 'FF-Shop-' + id : String(id));

/** Check monitor identity and ownership before revealing a task. Always allow a safe return. */
export function workspacePlan(layout: Layout, screens: Screen[], windows: WindowInfo[], action: string) {
  const visible = screens.filter((s) => s['workspace-is-visible']);
  const showing = visible.some((s) => order.some((id) => s.workspace === name(id, true)));
  const shop = action === 'shopping' || (action === 'switch' && !showing);
  if (
    !['home', 'shopping', 'switch'].includes(action) ||
    visible.length !== 3 ||
    !windows.some(
      (w) =>
        w['window-id'] === layout.homeId &&
        w['app-pid'] === layout.homePid &&
        order.some((i) => w.workspace === name(i, false))
    )
  )
    throw Error('Home unavailable');
  for (const id of order) {
    const pinned = (task: boolean) =>
      screens.some(
        (s) =>
          s['monitor-id'] === id &&
          s['monitor-name'] === layout.monitors[id - 1] &&
          s.workspace === name(id, task)
      );
    if (!pinned(false)) throw Error('Display changed');
    if (shop) {
      const members = windows.filter((w) => w.workspace === name(id, true));
      if (
        !pinned(true) ||
        members.length !== 1 ||
        members[0]['window-id'] !== layout.shopIds[id - 1] ||
        members[0]['app-pid'] !== layout.shopPid
      )
        throw Error('Shop membership changed');
    }
  }
  const id = shop ? layout.shopIds[0] : layout.homeId;
  const changes = order.filter(
    (i) => !visible.some((s) => s['monitor-id'] === i && s.workspace === name(i, shop))
  );
  const steps = changes.map((i) => ['workspace', name(i, shop)]);
  const focus =
    changes.length &&
    windows.some((w) => w['window-id'] === id && w['window-layout'] !== 'macos_native_fullscreen')
      ? id
      : undefined;
  if (focus) steps.push(['focus', '--window-id', String(focus)]);
  return { shop, focus, steps };
}
const runner = new RealRunner(2500);
export const run = (...args: string[]) => runner.run(args);
export async function screens(): Promise<Screen[]> {
  return JSON.parse(
    await run(
      'list-workspaces',
      '--all',
      '--format',
      '%{workspace} %{monitor-id} %{monitor-name} %{workspace-is-visible}',
      '--json'
    )
  );
}
export async function windows(scope: string): Promise<WindowInfo[]> {
  return JSON.parse(
    await run(
      'list-windows',
      scope,
      '--format',
      '%{window-id} %{app-pid} %{workspace} %{window-layout}',
      '--json'
    )
  );
}
/** Native focus is authoritative for full-screen Spaces, including when AeroSpace is between views. */
export async function focusWindow(): Promise<Pick<WindowInfo, 'window-id' | 'app-pid'> | undefined> {
  try {
    const { stdout } = await promisify(execFile)(resolve(__dirname, 'deck-controls'), ['focused'], {
      timeout: 1000
    });
    return JSON.parse(stdout);
  } catch {
    return (await windows('--focused').catch(() => []))[0];
  }
}
/** Display the actual workspace selection even when another process switches. */
export async function selectedTrial(): Promise<boolean | undefined> {
  const visible = (await screens()).filter((s) => s['workspace-is-visible']);
  for (const shop of [false, true])
    if (
      visible.length === 3 &&
      order.every((i) => visible.some((s) => s['monitor-id'] === i && s.workspace === name(i, shop)))
    )
      return shop;
  return undefined;
}

export const switchLock = 'state/switch.lock';
/** A dead process cannot hold a workspace switch across restarts. */
export async function claimSwitch(): Promise<void> {
  try {
    await symlink(String(process.pid), switchLock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const owner = Number(await readlink(switchLock));
    if (!Number.isSafeInteger(owner) || owner < 1) throw error;
    try {
      process.kill(owner, 0);
      throw new SwitchBusy('Switch already in progress');
    } catch (check) {
      if ((check as NodeJS.ErrnoException).code !== 'ESRCH') throw check;
    }
    if ((await readlink(switchLock)) !== String(owner)) throw error;
    await unlink(switchLock);
    await symlink(String(process.pid), switchLock);
  }
}

/** Never resize, minimize, close or relocate a window during a handoff. */
export async function switchTrial(trial: Trial, action: string): Promise<boolean> {
  if (process.env.DRY_RUN === '1') throw Error('Dry run');
  await claimSwitch();
  try {
    if ((await run('config', '--config-path')).trim() !== resolve('state/trial-aerospace.toml'))
      throw Error('Unexpected AeroSpace profile');
    const [before, live] = await Promise.all([screens(), windows('--all')]);
    const rollback = before.filter((s) => s['workspace-is-visible']).map((s) => ['workspace', s.workspace]);

    const plan = workspacePlan(trial.layout, before, live, action);
    if (!plan.steps.length) return plan.shop;
    if (plan.shop) await verifyBrowser(trial);
    try {
      for (const args of plan.steps) await run(...args);
      for (let attempt = 0; attempt < 8; attempt++) {
        await wait(150);
        const [selected, focused] = await Promise.all([selectedTrial(), focusWindow()]);
        if (selected === plan.shop && (!plan.focus || focused?.['window-id'] === plan.focus))
          return plan.shop;
      }
      throw Error('Focus not restored');
    } catch (error) {
      for (const step of rollback) await run(...step).catch(() => {});
      throw error;
    }
  } finally {
    await unlink(switchLock);
  }
}

const inbox = resolve(homedir(), '.block-agent', 'handoff');
/** Only read the opaque offer nonce, never private calendar text. */
export async function pendingHandoff(): Promise<{ token: string; id?: string } | undefined> {
  try {
    const offer = JSON.parse(await readFile(resolve(inbox, 'pending.json'), 'utf8'));
    if (
      offer.expires > Date.now() &&
      typeof offer.token === 'string' &&
      offer.token.length === 32 &&
      Array.from(offer.token as string).every((c) => '0123456789abcdef'.includes(c))
    )
      return { token: offer.token, id: typeof offer.id === 'string' ? offer.id : undefined };
  } catch {
    return;
  }
}
export async function pendingOffer(): Promise<string | undefined> {
  return (await pendingHandoff())?.token;
}
/** The first response from the Deck or native panel wins. */
export async function answerOffer(token: string, choice: string): Promise<void> {
  if (!token || token !== (await pendingOffer()) || !['stay', 'remind', 'accept'].includes(choice))
    throw Error('Expired offer');
  await writeFile(resolve(inbox, token + '.answer'), choice, { flag: 'wx', mode: 0o600 });
}

if (require.main === module) {
  void (async () => {
    const trial = await loadTrial();
    if (!trial || trial === 'invalid') throw Error('Trial missing');
    if (process.argv[3] && process.argv[3] !== trial.eventId) throw Error('Enrollment changed');
    console.log((await switchTrial(trial, process.argv[2])) ? 'shop' : 'home');
  })().catch(() => {
    console.error('Workspace unavailable');
    process.exitCode = 1;
  });
}
