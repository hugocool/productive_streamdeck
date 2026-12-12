import { profileFor } from './appProfiles';
import type { Arrangements } from './arrangements';
import { Layers, Picker, tabPage } from './core/layers';
import { SavedViews } from './core/savedViews';
import { Dictation } from './dictation';
import { supportsControl } from './macControls';

export type Key = {
  action: string;
  icon?: string;
  stamp?: string;
  offered?: boolean;
  pinned?: boolean;
  entry?: string;
  label: string;
  active?: boolean;
  dim?: boolean;
  slot?: number;
  tabId?: string;
  token?: string;
  number?: number;
};
export type Board = {
  layers: Layers;
  book?: Arrangements;
  app: string;
  views: Pick<SavedViews, 'slots' | 'current' | 'online'>;
  voice: Pick<Dictation, 'state' | 'language'> & { ready?: boolean; failure?: string };
  picker?: Picker;
  page: number;
  trial?: unknown;
  showingTrial?: boolean;
  pending?: string;
  pendingId?: string;
};
const labels: Record<string, string> = {
  dim: 'Dim',
  bright: 'Bright',
  sleep: 'Sleep 2s',
  system: 'System',
  work: 'Work',
  app: 'App',
  search: 'Spotlight',
  play: 'Play',
  back: 'Back',
  forward: 'Forward',
  prevTab: 'Prev tab',
  nextTab: 'Next tab',
  newTab: 'New tab',
  tabs: 'Tabs',
  find: 'Find',
  mic: 'Mic',
  camera: 'Camera',
  volDown: 'Softer',
  volUp: 'Louder',
  mute: 'Mac mute',
  prevTrack: 'Previous',
  nextTrack: 'Next'
};

/** Work takes the whole device. Only key 9 remains a layer switch here. */
function workKeys(board: Board, keys: Array<Key | null>, expanded: boolean): void {
  const book = board.book!;
  const { entries, pins } = book.data;
  const current = book.unlisted ? undefined : book.data.current;
  const previous = book.unlisted ? book.data.current : book.data.previous;
  const blocked = (id: string) => book.unavailable?.has(id) === true;
  const place = (idx: number, id: string, slot?: number) => {
    const item = entries.find((e) => e.id === id)!;
    if (blocked(id)) {
      if (slot === undefined)
        keys[idx] = { action: 'unavailable', label: item.name, entry: id, icon: 'error', dim: true };
      return;
    }
    keys[idx] = {
      action: 'arrangement',
      icon: item.icon,
      entry: id,
      label: item.name,
      active: id === current && book.online !== false,
      dim: book.online === false,
      slot,
      pinned: pins.includes(id)
    };
  };
  if (expanded) {
    keys.fill(null);
    keys[9] = { action: 'work', label: 'Return', icon: 'exit', active: true };
  }
  const offline = book.online === false;
  if (!expanded && offline) {
    keys[9]!.label = 'Work off';
    keys[9]!.dim = true;
    return;
  }
  if (!offline && expanded && book.library) {
    const pages = Math.ceil(entries.length / 9);
    const page = Math.min(book.page, pages - 1);
    entries.slice(page * 9, page * 9 + 9).forEach((item, i) => place(i, item.id));
    if (page > 0) keys[10] = { action: 'older', label: 'Prev', icon: 'back' };
    if (page + 1 < pages) keys[11] = { action: 'newer', label: 'Next', icon: 'forward' };
    keys[13] = { action: 'create', icon: 'plus', label: 'New' };
    keys[14] = { action: 'library', icon: 'work', label: 'Work' };
    return;
  }
  if (!offline)
    pins.forEach((id, slot) => {
      const idx = slot + (expanded ? 0 : 5);
      if (id) place(idx, id, slot);
      else
        keys[idx] = { action: 'emptyPin', label: expanded ? 'Hold pin' : '', icon: 'pin', dim: true, slot };
    });
  const prev: Key | null =
    previous && blocked(previous)
      ? null
      : {
          action: 'previous',
          icon: 'switch',
          label: 'Previous',
          entry: previous,
          dim: !previous
        };
  if (!expanded) {
    if (keys[3] === null) keys[3] = prev;
    if (board.pending) keys[9]!.label = 'Next up';
    return;
  }
  if (!offline) keys[4] = { action: 'create', icon: 'plus', label: 'New' };
  const offered =
    board.pending && board.pendingId ? book.schedule.find((b) => b.id === board.pendingId) : undefined;
  const schedule = offered ? [offered, ...book.schedule.filter((b) => b !== offered)] : book.schedule;
  const page = !offered && book.page * 4 < schedule.length ? book.page : 0;
  schedule.slice(page * 4, page * 4 + 4).forEach((block, i) => {
    const time = (stamp: number) =>
      new Date(stamp).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Amsterdam'
      });
    const detail = book.detail === block.id;
    keys[i + 5] = {
      action: 'previewBlock',
      offered: offered === block,
      label: detail ? time(block.end) : block.label,
      entry: block.id,
      icon: block.trial ? 'shopping' : 'calendar',
      stamp: time(block.start),
      active: false
    };
  });
  if (board.pending) {
    keys[10] = { action: 'stay', label: 'Stay', token: board.pending };
    keys[11] = { action: 'remind', label: 'Remind', token: board.pending };
    if (!offline && (offered || !board.pendingId) && !(offered?.trial && blocked('shop')))
      keys[12] = { action: 'accept', label: 'Stash', token: board.pending };
  } else if (!offline) {
    keys[10] = prev;
    keys[11] = {
      action: 'remember',
      label: current && current !== 'home' && current !== 'shop' ? 'Save' : 'Save as',
      icon: 'save'
    };
    if (current) keys[12] = { action: 'editEntry', entry: current, label: 'Edit', icon: 'edit' };
  }
  if (!offered && book.schedule.length > 4)
    keys[13] = { action: 'moreBlocks', icon: 'forward', label: 'More' };
  if (!offline) keys[14] = { action: 'library', label: 'Library', icon: 'book' };
}

/** Only expose commands for the app that owns the current focus. */
export function keyMap(board: Board): Array<Key | null> {
  const keys: Array<Key | null> = Array(15).fill(null);
  const { layers, app, voice, views, picker } = board;
  const set = (index: number, action: string, label = labels[action]) => {
    keys[index] = { action, label };
  };
  const controls = (start: number, actions: string[]) => {
    actions.forEach((action, i) => {
      if (supportsControl(action, app)) set(start + i, action);
    });
  };
  for (const [i, action] of ['system', 'work', 'app'].entries()) {
    keys[i * 5 + 4] = { action, label: labels[action], active: layers.layer === action };
  }
  const busy = voice.state === 'recording' || voice.state === 'processing';
  if (picker && !busy) {
    const { items, page, count } = tabPage(picker, board.page);
    items.forEach((tab, i) => {
      keys[i < 4 ? i : i + 1] = {
        action: 'tab',
        label: tab.title,
        tabId: tab.id,
        active: tab.id === picker.activeId,
        number: page * 8 + i + 1
      };
    });
    if (page > 0) set(10, 'prevPage', 'Prev');
    set(11, 'refresh', page + 1 + '/' + count);
    if (page + 1 < count) set(12, 'nextPage', 'Next');
    set(13, 'exit', 'Back');
    return keys;
  }
  const micLabel = {
    idle: 'Talk ' + voice.language,
    recording: voice.ready === false ? 'Starting' : 'Stop',
    processing: 'Working',
    error: voice.failure ?? 'Retry',
    unavailable: 'Setup'
  }[voice.state];
  keys[0] = {
    action: 'dictate',
    label: micLabel,
    active: voice.state === 'recording',
    dim: voice.state === 'unavailable'
  };
  controls(1, ['search', 'play']);
  if (busy) set(3, 'cancel', 'Cancel');
  if (layers.layer === 'system') {
    controls(5, ['volDown', 'volUp', 'mute']);
    set(8, 'language', voice.language);
    if (!busy) set(3, 'sleep');
    controls(10, ['prevTrack', 'nextTrack', 'dim', 'bright']);
    return keys;
  }
  if (board.book && layers.layer === 'work' && !busy) {
    workKeys(board, keys, true);
    return keys;
  }
  const profile = profileFor(app);
  if (profile && (layers.layer === 'home' || layers.layer === 'app')) {
    const row = layers.layer === 'home' ? (profile.home ?? profile.row) : profile.row;
    row.forEach((key, i) => (keys[10 + i] = { ...key, token: app }));
  }
  if (layers.layer === 'app') {
    if (app === 'com.microsoft.edgemac' && !busy) set(5, 'tabs');
    if (profile) {
      keys[14]!.label = profile.name;
      if (profile.extra) keys[6] = { ...profile.extra, token: app };
    }
    if (!busy && app && app !== 'com.bitwarden.desktop') {
      set(7, 'nextApp', 'Next app');
      set(8, 'nextWindow', 'Next win');
    }
  } else if (board.book) {
    workKeys(board, keys, false);
  } else if (board.trial === 'invalid') {
    set(5, 'error', 'Expired');
  } else if (board.trial) {
    keys[5] = { action: 'home', label: 'Home', active: board.showingTrial === false };
    keys[6] = { action: 'shopping', label: 'Shop', active: board.showingTrial === true };
    if (board.pending) {
      keys[9]!.label = 'Next up';
      if (layers.layer === 'work') {
        keys[10] = { action: 'stay', label: 'Stay', token: board.pending };
        keys[11] = { action: 'remind', label: 'Remind', token: board.pending };
        keys[12] = { action: 'accept', label: 'Stash', token: board.pending };
      }
    }
    set(8, 'switch', 'Switch');
  } else {
    views.slots.forEach((view, slot) => {
      if (view)
        keys[5 + slot] = {
          action: 'recall',
          label: view.name,
          slot,
          active: views.current === slot,
          dim: !views.online
        };
    });
  }
  if (layers.layer === 'work') {
    if (board.trial) return keys;
    if (!views.online) set(5, 'retry', 'Offline');
    else
      views.slots.forEach((_, slot) => {
        keys[10 + slot] = { action: 'save', label: 'Save ' + (slot + 1), slot };
      });
  } else if (supportsControl('mic', app)) {
    controls(10, ['mic', 'camera']);
  }
  return keys;
}
