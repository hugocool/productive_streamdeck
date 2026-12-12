import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

type Target = { targetId: string; windowId: number };
type Trial = {
  session: string;
  windows: (Target & { bounds: { left: number; top: number; width: number; height: number } })[];
};
type State = 'normal' | 'minimized' | 'fullscreen' | 'maximized';
const endpoint = 'http://127.0.0.1:9333/json/version';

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
      throw Error('Trial membership changed');
  }
}

/** Only an absent file opts back into general workspace controls. */
export async function loadTrial(): Promise<Trial | 'invalid' | undefined> {
  try {
    const data: Trial = JSON.parse(await readFile('state/edge-trial.json', 'utf8'));
    checkGroup(data, data.session, data.windows);
    return data;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'invalid';
  }
}

/** Connect to the explicitly enrolled local browser. Commands never address a focused or guessed window. */
export async function switchTrial(trial: Trial, action: string): Promise<boolean> {
  const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(1500) });
  const version = (await response.json()) as { webSocketDebuggerUrl: string };
  const url = new URL(version.webSocketDebuggerUrl);
  if (url.origin !== 'ws://127.0.0.1:9333' || url.pathname !== trial.session)
    throw Error('Different session');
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
  async function verify(): Promise<State[]> {
    const result = await call('Target.getTargets', { filter: [{ type: 'page' }] });
    const pages = await Promise.all(
      result.targetInfos.map(async (target: { targetId: string }) => {
        const { targetId } = target;
        const { windowId, bounds } = await call('Browser.getWindowForTarget', { targetId });
        return { targetId, windowId, state: bounds.windowState as State };
      })
    );
    checkGroup(trial, url.pathname, pages);
    return trial.windows.map((w) => pages.find((p) => p.targetId === w.targetId)!.state);
  }
  const timer = setTimeout(() => {
    fail();
    ws.close();
  }, 15000);
  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onclose = ws.onerror = () => {
        fail();
        reject(Error('Edge unavailable'));
      };
    });
    const states = await verify();
    const hide =
      action === 'stash' || (action === 'switch' && states.some((state) => state === 'fullscreen'));
    const setState = async (windowState: State) => {
      await Promise.all(
        trial.windows.map(({ windowId }) =>
          call('Browser.setWindowBounds', { windowId, bounds: { windowState } })
        )
      );
    };
    if (!hide && states.every((state) => state === 'fullscreen')) {
      await call('Target.activateTarget', { targetId: trial.windows[0].targetId });
      return true;
    }
    if (hide) {
      // macOS may report minimized windows as maximized. Never restore the
      // whole group just to minimize it a second time.
      if (states.includes('fullscreen')) {
        await Promise.all(
          trial.windows.map(({ windowId }, i) =>
            states[i] === 'fullscreen'
              ? call('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
              : undefined
          )
        );
        await wait(1250);
        await verify();
      }
      await setState('minimized');
      await wait(400);
      if ((await verify()).some((s) => s === 'fullscreen' || s === 'normal')) throw Error('Incomplete stash');
      return false;
    }
    await setState('normal');
    await wait(1250);
    await verify();
    await Promise.all(
      trial.windows.map(({ windowId, bounds }) => call('Browser.setWindowBounds', { windowId, bounds }))
    );
    await wait(400);
    await verify();
    await setState('fullscreen');
    await wait(1400);
    if (!(await verify()).every((state) => state === 'fullscreen')) throw Error('Incomplete full screen');
    await call('Target.activateTarget', { targetId: trial.windows[0].targetId });
    return true;
  } finally {
    clearTimeout(timer);
    ws.close();
  }
}
