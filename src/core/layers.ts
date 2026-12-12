export type Layer = 'home' | 'system' | 'work' | 'app';
export const modifiers: Partial<Record<number, Layer>> = { 4: 'system', 9: 'work', 14: 'app' };
export const holdMs = 360;

/** A momentary key overrides the last latched layer until its release. */
export class Layers {
  private latched: Layer = 'home';
  private pressed?: { key: number; layer: Layer; since: number; chord: boolean };

  get layer(): Layer {
    return this.pressed?.layer ?? this.latched;
  }

  get momentary(): boolean {
    return Boolean(this.pressed);
  }

  down(key: number, now: number): void {
    if (this.pressed) {
      if (this.pressed.key !== key) this.pressed.chord = true;
      return;
    }
    const layer = modifiers[key];
    if (layer) this.pressed = { key, layer, since: now, chord: false };
  }

  up(key: number, now: number): void {
    const press = this.pressed;
    if (!press || key !== press.key) return;
    if (!press.chord && now - press.since < holdMs) {
      this.latched = this.latched === press.layer ? 'home' : press.layer;
    }
    this.pressed = undefined;
  }
}

export function speechGesture(
  state: string,
  event: 'up' | 'down',
  duration: number
): 'start' | 'stop' | 'none' {
  if (state === 'recording') return event === 'down' || duration >= holdMs ? 'stop' : 'none';
  if (event === 'down' && (state === 'idle' || state === 'error')) return 'start';
  return 'none';
}

export type Picker = { windowId: string; tabs: { id: string; title: string }[]; activeId: string };

/** The first eight non-modifier keys are tabs. */
export function tabPage(list: Picker, requested?: number) {
  const count = Math.max(1, Math.ceil(list.tabs.length / 8));
  const active = list.tabs.findIndex((tab) => tab.id === list.activeId);
  const page = Math.max(0, Math.min(requested ?? Math.floor(active / 8), count - 1));
  return { page, count, items: list.tabs.slice(page * 8, page * 8 + 8) };
}
