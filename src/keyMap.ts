import { Layers, Picker, tabPage } from './core/layers';
import { SavedViews } from './core/savedViews';
import { Dictation } from './dictation';
import { supportsControl } from './macControls';

export type Key = {
  action: string;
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
  app: string;
  views: Pick<SavedViews, 'slots' | 'current' | 'online'>;
  voice: Pick<Dictation, 'state' | 'language'> & { ready?: boolean };
  picker?: Picker;
  page: number;
  trial?: unknown;
  showingTrial?: boolean;
  pending?: string;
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
  mute: 'Mute',
  prevTrack: 'Previous',
  nextTrack: 'Next'
};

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
    error: 'Retry',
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
  if (layers.layer === 'app') {
    if (app === 'com.microsoft.edgemac' && !busy) set(5, 'tabs');
    controls(6, ['newTab']);
    controls(10, ['find', 'forward', 'prevTab', 'nextTab']);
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
  } else if (layers.layer !== 'app') {
    controls(10, ['back', 'forward', 'prevTab', 'nextTab']);
  }
  return keys;
}
