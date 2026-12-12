import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  focusWindow,
  ChangedBrowser,
  SwitchBusy,
  verifyBrowser,
  workspacePlan,
  claimSwitch,
  Layout,
  run,
  Screen,
  screens,
  switchLock,
  switchTrial,
  Trial,
  WindowInfo,
  windows
} from './edgeTrial';

const file = 'state/arrangements.json';
const config = 'state/trial-aerospace.toml';
const panel = resolve(__dirname, 'deck-arrangement');
const execute = promisify(execFile);
const icons = ['home', 'shopping', 'code', 'calendar', 'music', 'chat', 'book', 'work', 'star', 'globe'];
type Focus = { id: number; pid: number };
type View = { spaces: string[]; focus?: Focus };
export type Entry = View & { id: string; name: string; icon: string };
export type Book = {
  entries: Entry[];
  pins: (string | null)[];
  monitors: string[];
  current?: string;
  previous?: string;
};
type Edit = { name: string; icon: string; slot: number; empty: boolean };
export type Block = { id: string; start: number; end: number; label: string; trial: boolean };
const home = ['1', '2', '3'];
const shop = ['FF-Shop-1', 'FF-Shop-2', 'FF-Shop-3'];
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((s, i) => s === b[i]);

/** A manual mix is distinct from a checkout of the complete scheduled Shop task. */
function mixedShop(spaces: string[]): boolean {
  return spaces.some((s) => shop.includes(s)) && !same(spaces, shop);
}

/** A manual pin can share a whole test window only while the original owner is its sole occupant. */
function checkSharedWindows(spaces: string[], ownership?: { layout: Layout; live: WindowInfo[] }): void {
  if (!mixedShop(spaces)) return;
  if (!ownership) throw Error('Missing window ownership');
  const { layout, live } = ownership;
  spaces.forEach((space, index) => {
    if (!shop.includes(space)) return;
    // macOS owns fullscreen Spaces. AeroSpace can attribute them to an unrelated desktop.
    const members = live.filter(
      (w) => w.workspace === space && w['window-layout'] !== 'macos_native_fullscreen'
    );
    if (
      space !== shop[index] ||
      members.length !== 1 ||
      members[0]['window-id'] !== layout.shopIds[index] ||
      members[0]['app-pid'] !== layout.shopPid
    )
      throw Error('Shared window changed');
  });
}

/** Seed the personal pins from the existing live enrollment, without changing its ownership. */
export function initialBook(m: Layout): Book {
  return {
    entries: [
      { id: 'home', name: 'Home', icon: 'home', spaces: home, focus: { id: m.homeId, pid: m.homePid } },
      {
        id: 'shop',
        name: 'Shop',
        icon: 'shopping',
        spaces: shop,
        focus: { id: m.shopIds[0], pid: m.shopPid }
      }
    ],
    pins: ['home', 'shop', null, null],
    monitors: m.monitors,
    current: 'home',
    previous: 'shop'
  };
}

/** A pin is a shortcut. Replacing it leaves the displaced entry in the library. */
export function editEntry(
  data: Book,
  id: string,
  edit: Edit,
  view?: View,
  ownership?: { layout: Layout; live: WindowInfo[] }
): Book {
  const previous = data.entries.find((e) => e.id === id);
  const { slot, name, icon } = edit;
  if (view) checkSharedWindows(view.spaces, ownership);
  if (
    !Number.isInteger(slot) ||
    slot < -1 ||
    slot > 3 ||
    !icons.includes(icon) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 128 ||
    (!previous && !view)
  )
    throw Error('Invalid arrangement');
  const entry: Entry = { ...(view ?? previous!), id, name, icon };
  const pins = data.pins.map((p) => (p === id ? null : p));
  if (slot >= 0) pins[slot] = id;
  return {
    ...data,
    pins,
    entries: previous ? data.entries.map((e) => (e.id === id ? entry : e)) : [...data.entries, entry]
  };
}

/** Keep two distinct identities so Previous acts like a toggle. */
export function markCurrent(data: Book, id: string): Book {
  return data.current === id ? data : { ...data, current: id, previous: data.current ?? data.previous };
}

/** A source can span ordinary and trial displays without being a valid recall destination. */
function checkDisplays(spaces: string[], monitors: string[], all: Screen[]): void {
  if (
    spaces.length !== 3 ||
    monitors.length !== 3 ||
    all.filter((s) => s['workspace-is-visible']).length !== 3 ||
    !spaces.every((ws, i) =>
      all.some((s) => s.workspace === ws && s['monitor-id'] === i + 1 && s['monitor-name'] === monitors[i])
    )
  )
    throw Error('Display mapping changed');
}

/** Windows stay on their original workspaces. Reuse focus only for the same process and window. */
export function plannedView(
  view: View,
  monitors: string[],
  all: Screen[],
  live: WindowInfo[],
  layout?: Layout
): string[][] {
  checkSharedWindows(view.spaces, layout ? { layout, live } : undefined);
  checkDisplays(view.spaces, monitors, all);
  const target = live.find(
    (w) =>
      w['window-id'] === view.focus?.id &&
      w['app-pid'] === view.focus.pid &&
      w['window-layout'] !== 'macos_native_fullscreen' &&
      view.spaces.includes(w.workspace)
  );
  const order = view.spaces.filter((s) => s !== target?.workspace);
  if (target) order.push(target.workspace);
  // Leave old test desktops before showing new ones during a mixed-to-mixed switch.
  if (mixedShop(view.spaces)) order.sort((a, b) => Number(shop.includes(a)) - Number(shop.includes(b)));
  const steps = order.map((s) => ['workspace', s]);
  if (target) steps.push(['focus', '--window-id', String(target['window-id'])]);
  return steps;
}

/** Add only generated identifiers to the dedicated trial profile. Never write user labels into TOML. */
export function addSpaces(source: string, names: string[]): string {
  const marker = '[workspace-to-monitor-force-assignment]';
  const line = source.split('\n').find((s) => s.startsWith('persistent-workspaces = [') && s.endsWith(']'));
  if (
    !line ||
    !source.includes(marker) ||
    names.length !== 3 ||
    names.some(
      (n, i) =>
        !n.startsWith('FF-') ||
        !n.endsWith('-' + (i + 1)) ||
        !Array.from(n).every((c) => 'abcdef0123456789F-'.includes(c))
    )
  )
    throw Error('Unexpected config');
  return source
    .replace(line, line.slice(0, -1) + ',' + names.map((n) => JSON.stringify(n)).join(',') + ']')
    .replace(marker, marker + '\n' + names.map((n, i) => JSON.stringify(n) + ' = ' + (i + 1)).join('\n'));
}

/** Only preview a recent poller's live or future blocks. */
export function upcoming(feed: { updated: number; items: Block[] }, now: number): Block[] {
  if (
    !feed ||
    !Array.isArray(feed.items) ||
    !Number.isFinite(feed.updated) ||
    feed.updated > now + 30000 ||
    now - feed.updated > 720000
  )
    return [];
  return feed.items
    .filter(
      (b) =>
        b &&
        typeof b.id === 'string' &&
        typeof b.label === 'string' &&
        typeof b.trial === 'boolean' &&
        Number.isFinite(b.start) &&
        Number.isFinite(b.end) &&
        b.end > now &&
        b.end > b.start
    )
    .sort((a, b) => a.start - b.start);
}

async function atomic(path: string, content: string): Promise<void> {
  const tmp = path + '.' + randomUUID();
  await writeFile(tmp, content, { mode: 0o600, flag: 'wx' });
  await rename(tmp, path);
}
function visible(all: Screen[]): string[] {
  return all
    .filter((s) => s['workspace-is-visible'])
    .sort((a, b) => a['monitor-id'] - b['monitor-id'])
    .map((s) => s.workspace);
}
async function capture(): Promise<View> {
  const [all, w] = await Promise.all([screens(), focusWindow()]);
  return { spaces: visible(all), focus: w ? { id: w['window-id'], pid: w['app-pid'] } : undefined };
}
function valid(data: Book): boolean {
  return (
    Array.isArray(data.entries) &&
    Array.isArray(data.pins) &&
    data.pins.length === 4 &&
    data.pins.every((id) => id === null || data.entries.some((e) => e.id === id)) &&
    new Set(data.entries.map((e) => e.id)).size === data.entries.length &&
    data.entries.every(
      (e) =>
        typeof e.id === 'string' &&
        typeof e.name === 'string' &&
        icons.includes(e.icon) &&
        Array.isArray(e.spaces) &&
        e.spaces.length === 3 &&
        e.spaces.every((s) => typeof s === 'string' && s.length > 0 && !s.startsWith('-'))
    ) &&
    Array.isArray(data.monitors) &&
    data.monitors.length === 3
  );
}

export class Arrangements {
  data: Book;
  detail?: string;
  library = false;
  page = 0;
  schedule: Block[] = [];
  online = false;
  unlisted = false;
  readonly unavailable = new Set<string>();
  private dialog = new AbortController();
  close(): void {
    this.dialog.abort();
  }
  constructor(readonly trial: Trial) {
    this.data = initialBook(trial.layout);
  }
  async load(): Promise<void> {
    try {
      const stored: Book = JSON.parse(await readFile(file, 'utf8'));
      if (!valid(stored) || !same(stored.monitors, this.data.monitors))
        throw Error('Invalid arrangement file');
      this.data = stored;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    await this.refresh();
  }
  /** Write only the existing book format. Health observations stay in memory. */
  private async persist(next: Book): Promise<void> {
    if (this.dialog.signal.aborted || process.env.DRY_RUN === '1' || !valid(next))
      throw Error('Refusing to persist');
    await mkdir('state', { recursive: true, mode: 0o700 });
    await atomic(file, JSON.stringify(next));
  }
  private async save(next: Book): Promise<void> {
    for (const [slot, id] of next.pins.entries()) {
      if (!id || id === this.data.pins[slot]) continue;
      const item = next.entries.find((e) => e.id === id);
      if (!item || this.unavailable.has(id) || (same(item.spaces, shop) && this.unavailable.has('shop')))
        throw Error('Workspace unavailable');
    }
    await this.persist(next);
    this.data = next;
    this.unlisted = false;
  }
  async refreshSchedule(): Promise<void> {
    const feed = await readFile(resolve(homedir(), '.block-agent/handoff/upcoming.json'), 'utf8')
      .then((s) => upcoming(JSON.parse(s), Date.now()))
      .catch(() => []);
    this.schedule = feed;
  }
  /** Read the same pinned displays and window identities used by checkout, without executing a plan. */
  private async snapshot(): Promise<{ all: Screen[]; live: WindowInfo[] }> {
    const [all, live] = await Promise.all([screens(), windows('--all'), this.profile()]);
    return { all, live };
  }

  /** Check only the enrolled process. A timeout is not proof of changed membership. */
  private async browser(): Promise<void> {
    await verifyBrowser(this.trial, 500);
  }

  /** Keep slot positions, Library and navigation history intact, including a mixed visible arrangement. */
  private async removePins(ids: Set<string>): Promise<void> {
    if (this.dialog.signal.aborted || process.env.DRY_RUN === '1') return;
    if (!this.data.pins.some((id) => id && ids.has(id))) return;
    const next = { ...this.data, pins: this.data.pins.map((id) => (id && ids.has(id) ? null : id)) };
    await this.persist(next);
    this.data = next;
  }

  /** Check browser membership once for every shortcut that references the same three test windows. */
  private async browserStatus(): Promise<'ready' | 'changed' | 'offline'> {
    try {
      await this.browser();
      return 'ready';
    } catch (e) {
      return e instanceof ChangedBrowser ? 'changed' : 'offline';
    }
  }

  /** A tab can change while the Deck is idle. Never wake AeroSpace or switch windows here. */
  async checkBrowserPins(): Promise<void> {
    const related = this.data.entries.filter((e) => same(e.spaces, shop));
    if (!this.online || !related.some((e) => this.data.pins.includes(e.id))) return;
    const state = await this.browserStatus();
    for (const e of related) {
      if (state === 'ready') this.unavailable.delete(e.id);
      else this.unavailable.add(e.id);
    }
    if (state === 'changed') await this.removePins(new Set(related.map((e) => e.id)));
  }

  /** Only stable display mappings can provide evidence against an individual shortcut. */
  async refresh(checkBrowser = true): Promise<void> {
    try {
      const { all, live } = await this.snapshot();
      if (
        !Array.isArray(live) ||
        !live.length ||
        !live.every(
          (w) =>
            w &&
            Number.isSafeInteger(w['window-id']) &&
            Number.isSafeInteger(w['app-pid']) &&
            typeof w.workspace === 'string'
        )
      )
        throw Error('Incomplete window snapshot');
      const selected = visible(all);
      if (
        selected.length !== 3 ||
        !this.data.monitors.every((name, i) =>
          all.some(
            (s) => s['workspace-is-visible'] && s['monitor-id'] === i + 1 && s['monitor-name'] === name
          )
        )
      )
        throw Error('Display mapping changed');
      const match =
        this.data.entries.find((e) => same(e.spaces, selected) && e.id === this.data.current) ??
        this.data.entries.find((e) => same(e.spaces, selected));
      this.unlisted = !match;
      if (match) this.data = markCurrent(this.data, match.id);
      const broken = new Set<string>();
      const shopIds = new Set<string>();
      for (const item of this.data.entries) {
        try {
          if (same(item.spaces, shop)) {
            workspacePlan(this.trial.layout, all, live, 'shopping');
            shopIds.add(item.id);
          } else if (item.id === 'home') workspacePlan(this.trial.layout, all, live, 'home');
          else plannedView(item, this.data.monitors, all, live, this.trial.layout);
        } catch {
          broken.add(item.id);
        }
      }
      const state = !checkBrowser
        ? this.unavailable.has('shop')
          ? 'offline'
          : 'ready'
        : shopIds.size
          ? await this.browserStatus()
          : 'ready';
      this.unavailable.clear();
      for (const id of broken) this.unavailable.add(id);
      for (const id of shopIds) {
        if (state !== 'ready') this.unavailable.add(id);
        if (state === 'changed') broken.add(id);
      }
      await this.removePins(broken);
      this.online = true;
    } catch {
      this.online = false;
    }
  }
  private entry(id: string): Entry {
    const result = this.data.entries.find((e) => e.id === id);
    if (!result) throw Error('Unknown arrangement');
    return result;
  }
  /** Hold a blank pin to place the current arrangement there. */
  async pin(slot: number): Promise<void> {
    await this.refresh();
    if (!this.online) throw Error('Displays unavailable');
    if (this.unlisted) return this.edit(undefined, slot);
    if (this.data.pins[slot] !== null || !this.data.current) throw Error('Pin unavailable');
    const current = this.entry(this.data.current);
    if (this.unavailable.has(current.id)) throw Error('Workspace unavailable');
    await this.save(editEntry(this.data, current.id, { ...current, slot, empty: false }));
  }
  /** Keep cancellation separate from an invalid or failed save. */
  private async choose(options: object): Promise<Edit | undefined> {
    const { stdout } = await execute(panel, [JSON.stringify(options)], {
      timeout: 180000,
      signal: this.dialog.signal
    });
    if (this.dialog.signal.aborted || !stdout.trim()) return;
    return JSON.parse(stdout);
  }
  async edit(id?: string, slot?: number): Promise<void> {
    const item = id ? this.entry(id) : undefined;
    const snapshot = await capture();
    let canCapture = true;
    if (!item && mixedShop(snapshot.spaces)) {
      try {
        checkSharedWindows(snapshot.spaces, { layout: this.trial.layout, live: await windows('--all') });
      } catch {
        canCapture = false;
      }
    } else if (!item && same(snapshot.spaces, shop)) {
      await this.refresh();
      canCapture = this.online && !this.unavailable.has('shop');
    }
    const options = {
      mode: item ? 'edit' : 'new',
      name: item?.name ?? '',
      icon: item?.icon ?? 'work',
      slot: slot ?? (item ? this.data.pins.indexOf(item.id) : this.data.pins.indexOf(null)),
      pins: this.data.pins.map((p) => (p ? this.entry(p).name : null)),
      displays: this.data.monitors,
      partialShop: mixedShop(snapshot.spaces),
      canCapture,
      shared: this.data.entries.some((e) => same(e.spaces, snapshot.spaces))
    };
    const edit = await this.choose(options);
    if (!edit) return;
    if (item) {
      if (edit.slot >= 0) {
        await this.refresh();
        if (!this.online || this.unavailable.has(item.id)) throw Error('Workspace unavailable');
      }
      await this.save(editEntry(this.data, item.id, edit));
      return;
    }
    await this.create(edit, snapshot);
  }
  async create(edit: Edit, snapshot: View): Promise<void> {
    const id = randomUUID();
    const view = edit.empty ? { spaces: [1, 2, 3].map((i) => 'FF-' + id + '-' + i) } : snapshot;
    if (same(view.spaces, shop)) {
      await this.refresh();
      if (!this.online || this.unavailable.has('shop')) throw Error('Workspace unavailable');
    }
    if (process.env.DRY_RUN === '1') throw Error('Dry run');
    await claimSwitch();
    try {
      await this.profile();
      const before = await screens();
      if (!same(visible(before), snapshot.spaces)) throw Error('View changed during edit');
      checkDisplays(snapshot.spaces, this.data.monitors, before);
      const ownership = mixedShop(view.spaces)
        ? { layout: this.trial.layout, live: await windows('--all') }
        : undefined;
      const updated = editEntry(this.data, id, edit, view, ownership);
      const next = edit.empty ? updated : markCurrent(updated, id);
      if (edit.empty) {
        const original = await readFile(config, 'utf8');
        const changed = addSpaces(original, view.spaces);
        await atomic(config, changed);
        try {
          await run('reload-config', '--no-gui');
          // Provision in the background. Only an explicit recall may switch workspaces.
          const after = await screens();
          checkDisplays(view.spaces, this.data.monitors, after);
          if (!same(visible(after), snapshot.spaces)) throw Error('View changed during creation');
          await this.save(next);
          this.unlisted = !next.entries.some((e) => same(e.spaces, snapshot.spaces));
        } catch (error) {
          await atomic(config, original);
          await run('reload-config', '--no-gui');
          throw error;
        }
      } else await this.save(next);
      this.library = false;
    } finally {
      await unlink(switchLock);
    }
  }
  /** Refresh only the current live view's focus. Never steal windows from another view. */
  async remember(): Promise<void> {
    if (!this.data.current) throw Error('No current arrangement');
    const entry = this.entry(this.data.current);
    const snapshot = await capture();
    if (!same(snapshot.spaces, entry.spaces)) throw Error('View changed');
    if (entry.id === 'home' || entry.id === 'shop') {
      await this.edit();
      return;
    }
    await this.save({
      ...this.data,
      entries: this.data.entries.map((e) => (e === entry ? { ...entry, ...snapshot } : e))
    });
  }
  private async profile(): Promise<void> {
    if ((await run('config', '--config-path')).trim() !== resolve(config))
      throw Error('Unexpected AeroSpace profile');
  }
  private async restore(snapshot: View): Promise<void> {
    const active = visible(await screens().catch(() => []));
    const order = [...snapshot.spaces].sort((a, b) => Number(shop.includes(a)) - Number(shop.includes(b)));
    for (const s of order) if (!active.includes(s)) await run('workspace', s).catch(() => {});
    // Do not steal focus during recovery. The user may already be typing.
  }
  private async show(view: View, original: View): Promise<void> {
    const [all, live] = await Promise.all([screens(), windows('--all')]);
    const steps = plannedView(view, this.data.monitors, all, live, this.trial.layout);
    try {
      for (const args of steps) {
        if (args[0] === 'workspace' && original.spaces.includes(args[1])) continue;
        await run(...args);
      }
      const focus = steps.find((s) => s[0] === 'focus');
      for (let i = 0; i < 8; i++) {
        await wait(160);
        if (
          same(visible(await screens()), view.spaces) &&
          (!focus || String((await focusWindow())?.['window-id']) === focus[2])
        )
          return;
      }
      throw Error('AeroSpace did not settle');
    } catch (error) {
      await this.restore(original);
      throw error;
    }
  }
  /** Resolve Previous after external switches without polling AeroSpace in the background. */
  async recall(requested?: string): Promise<void> {
    if (process.env.DRY_RUN === '1') throw Error('Dry run');
    // Checkout has its own final browser guard. Keep Home independent of Edge.
    await this.refresh(false);
    if (!this.online) throw Error('Workspace manager unavailable');
    const id = requested ?? (this.unlisted ? this.data.current : this.data.previous);
    if (!id || (!this.unlisted && id === this.data.current)) return;
    if (this.unavailable.has(id)) throw Error('Workspace unavailable');
    try {
      await this.checkout(id);
    } catch (error) {
      if (!(error instanceof SwitchBusy)) {
        await this.refresh();
        // A timeout alone only suspends the shortcut until the next health check.
        this.unavailable.add(id);
      }
      throw error;
    }
    await this.save(markCurrent(this.data, id));
    this.library = false;
  }

  private async checkout(id: string): Promise<void> {
    const item = this.entry(id);
    if (same(item.spaces, shop)) await switchTrial(this.trial, 'shopping');
    else if (item.id === 'home') await switchTrial(this.trial, 'home');
    else {
      await claimSwitch();
      try {
        await this.profile();
        await this.show(item, await capture());
      } finally {
        await unlink(switchLock);
      }
    }
  }
}
