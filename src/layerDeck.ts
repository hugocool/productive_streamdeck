import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { StreamDeck } from '@elgato-stream-deck/node';
import { Layers, modifiers, Picker, speechGesture, tabPage } from './core/layers';
import { SavedViews } from './core/savedViews';
import { Dictation } from './dictation';
import { Key, keyMap } from './keyMap';
import { renderKey } from './keyImage';
import { chooseTab, readTabs, runControl, watchFrontApp } from './macControls';

const promptName = `on run argv
  set answer to display dialog "Save the current monitors in slot " & (item 1 of argv) & "?" default answer (item 2 of argv) buttons {"Cancel", "Save"} default button "Save"
  return text returned of answer
end run`;

/** Serialise USB writes and coalesce repaints that arrive mid-frame. */
export class LayerDeck {
  readonly layers = new Layers();
  readonly views = new SavedViews();
  readonly voice = new Dictation(() => this.repaint());
  app = '';
  picker?: Picker;
  page = 0;
  private generation = 0;
  private announced = false;
  private speechDown?: number;
  private sleepTimer?: NodeJS.Timeout;
  private working = false;
  private closed = false;
  private rendered: string[] = [];
  private drawing = false;
  private inputs: { index: number; down: boolean }[] = [];
  private refreshing = false;
  private dirty = false;
  private errorKey?: number;
  private clearError?: NodeJS.Timeout;
  private stopWatching?: () => void;
  private checkViews?: NodeJS.Timeout;

  constructor(
    private device: StreamDeck,
    private disconnect: () => void
  ) {}

  async start(): Promise<void> {
    await this.views.load();
    await Promise.all([this.voice.init(), this.views.refresh()]);
    if (this.closed) return;
    this.stopWatching = watchFrontApp((id) => {
      if (id !== this.app) {
        this.app = id;
        this.dismissPicker();
        this.repaint();
      }
    });
    this.checkViews = setInterval(async () => {
      if (this.working || this.refreshing) return;
      this.refreshing = true;
      await this.views.refresh();
      this.refreshing = false;
      this.repaint();
    }, 5000);
    this.device.on('down', (key) => this.input(key, true));
    this.device.on('up', (key) => this.input(key, false));
    this.repaint();
  }

  /** The USB driver emits a single report in key-index order. */
  private input(index: number, down: boolean): void {
    this.inputs.push({ index, down });
    if (this.inputs.length > 1) return;
    queueMicrotask(() => {
      if (this.closed) return;
      const batch = this.inputs.splice(0);
      for (const key of batch) if (key.down && modifiers[key.index]) this.down(key.index);
      for (const key of batch) if (key.down && !modifiers[key.index]) this.down(key.index);
      for (const key of batch) if (!key.down) this.up(key.index);
    });
  }

  private dismissPicker(): void {
    this.picker = undefined;
    this.generation++;
  }

  private repaint(): void {
    if (this.closed || !this.stopWatching) return;
    this.dirty = true;
    if (!this.drawing) void this.draw().catch(this.disconnect);
  }

  private async draw(): Promise<void> {
    this.drawing = true;
    while (this.dirty && !this.closed) {
      this.dirty = false;
      const keys = keyMap(this);
      if (this.errorKey !== undefined) keys[this.errorKey] = { action: 'error', label: 'Failed' };
      await Promise.all(
        keys.map(async (key, i) => {
          const signature = JSON.stringify(key);
          if (signature === this.rendered[i]) return;
          const pixels = await renderKey(key, this.device.ICON_SIZE);
          if (this.closed) return;
          await this.device.fillKeyBuffer(i, pixels, { format: 'rgb' });
          this.rendered[i] = signature;
        })
      );
      if (!this.closed && !this.announced && !this.dirty) {
        console.log('Deck ready: 15 keys rendered. Dictation:', this.voice.state, 'Work:', this.views.online);
        this.announced = true;
      }
    }
    this.drawing = false;
  }

  private down(index: number): void {
    const now = performance.now();
    clearTimeout(this.sleepTimer);
    this.layers.down(index, now);
    if (modifiers[index]) {
      this.dismissPicker();
      this.repaint();
      return;
    }
    const key = keyMap(this)[index];
    if (!key || this.errorKey === index) return;
    if (process.env.DRY_RUN === '1' && key.action !== 'recall') return;
    // A quick modifier chord may precede the new image. Sensitive actions
    // always wait for the corresponding label to reach the device.
    const chord =
      this.layers.momentary &&
      ['tabs', 'volDown', 'volUp', 'mute', 'language', 'prevTrack', 'nextTrack', 'find', 'newTab'].includes(
        key.action
      );
    if (!chord && this.rendered[index] !== JSON.stringify(key)) return;
    if (key.action === 'dictate') {
      if (this.voice.state === 'unavailable') {
        void this.voice.init();
        return;
      }
      const gesture = speechGesture(this.voice.state, 'down', 0);
      if (gesture === 'start') {
        this.speechDown = now;
        this.voice.start();
      } else if (gesture === 'stop') this.voice.stop();
      return;
    }
    if (key.action === 'cancel') {
      this.voice.cancel();
      return;
    }
    if (this.working) return;
    if (key.action === 'sleep') {
      this.sleepTimer = setTimeout(() => {
        if (!this.closed && !this.working && keyMap(this)[index]?.action === 'sleep')
          this.dispatch(key, index);
      }, 2000);
      return;
    }
    this.dispatch(key, index);
  }

  private dispatch(key: Key, index: number): void {
    this.working = true;
    void this.press(key)
      .catch(() => {
        if (this.closed) return;
        this.errorKey = index;
        clearTimeout(this.clearError);
        this.clearError = setTimeout(() => {
          this.errorKey = undefined;
          this.repaint();
        }, 1200);
      })
      .finally(() => {
        this.working = false;
        this.repaint();
      });
  }

  private up(index: number): void {
    const now = performance.now();
    if (index === 3 || modifiers[index]) clearTimeout(this.sleepTimer);
    this.layers.up(index, now);
    if (index === 0 && this.speechDown !== undefined) {
      if (speechGesture(this.voice.state, 'up', now - this.speechDown) === 'stop') this.voice.stop();
      this.speechDown = undefined;
    }
    if (this.layers.layer !== 'app' && modifiers[index]) this.dismissPicker();
    this.repaint();
  }

  private async press(key: Key): Promise<void> {
    switch (key.action) {
      case 'language':
        return this.voice.toggleLanguage();
      case 'retry':
        return this.views.refresh();
      case 'save': {
        const slot = key.slot!;
        const label = this.views.slots[slot]?.name ?? 'View ' + (slot + 1);
        const result = await promisify(execFile)(
          '/usr/bin/osascript',
          ['-e', promptName, '--', String(slot + 1), label],
          { timeout: 60000 }
        ).catch(() => null);
        const name = result?.stdout.trim();
        if (name && !this.closed) await this.views.save(slot, name);
        return;
      }
      case 'recall':
        return this.views.recall(key.slot!);
      case 'tabs':
      case 'refresh': {
        const stamp = ++this.generation;
        const list = await readTabs();
        if (this.closed || stamp !== this.generation || this.layers.layer !== 'app') return;
        this.picker = list;
        this.page = tabPage(list).page;
        return;
      }
      case 'prevPage':
        this.page--;
        return;
      case 'nextPage':
        this.page++;
        return;
      case 'exit':
        this.dismissPicker();
        return;
      case 'tab': {
        const window = this.picker!.windowId;
        await chooseTab(window, key.tabId!);
        this.dismissPicker();
        return;
      }
      default:
        return runControl(key.action, this.app);
    }
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.sleepTimer);
    this.stopWatching?.();
    clearInterval(this.checkViews);
    clearTimeout(this.clearError);
    this.voice.cancel();
    this.device.removeAllListeners('down');
    this.device.removeAllListeners('up');
  }
}
