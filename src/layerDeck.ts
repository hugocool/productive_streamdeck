import {
  canReturn,
  confirmRaise,
  cycle,
  focused,
  playerWindow,
  raiseWindow,
  windowSnapshot,
  WindowRef
} from './windowCycle';
import { profileFor } from './appProfiles';
import { Arrangements } from './arrangements';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { StreamDeck } from '@elgato-stream-deck/node';
import { loadTrial, switchTrial, pendingHandoff, answerOffer } from './edgeTrial';
import { holdMs, Layers, modifiers, Picker, speechGesture, tabPage } from './core/layers';
import { SavedViews } from './core/savedViews';
import { Dictation } from './dictation';
import { Key, keyMap } from './keyMap';
import { renderKey } from './keyImage';
import { chooseTab, readTabs, runControl, watchFrontApp, media, playingPlayer } from './macControls';

type ReturnFocus = { source: WindowRef; revision: number };
type PlayPress = {
  index: number;
  since: number;
  revision: number | Promise<number | undefined>;
  timer: NodeJS.Timeout;
  held: boolean;
  restore?: () => Promise<ReturnFocus | undefined>;
};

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
  trial?: Awaited<ReturnType<typeof loadTrial>>;
  showingTrial?: boolean;
  book?: Arrangements;
  private held?: { index: number; key: Key; timer: NodeJS.Timeout };
  pending?: string;
  pendingId?: string;
  volume?: string;
  private levelAction?: string;
  private notice?: { index: number; action: string; label: string };
  private clearNotice?: NodeJS.Timeout;
  private clearLevel?: NodeJS.Timeout;
  private player?: string;
  private audioFeedback?: number;
  private clearFeedback?: NodeJS.Timeout;
  private audio = Promise.resolve();
  private play?: PlayPress;
  private returning?: Promise<ReturnFocus | undefined>;
  private generation = 0;
  private announced = false;
  private speechDown?: number;
  private sleepTimer?: NodeJS.Timeout;
  private working = false;
  private closed = false;
  private rendered: string[] = [];
  private painted: string[] = [];
  private drawing = false;
  private inputs: { index: number; down: boolean }[] = [];
  private refreshing = false;
  private dirty = false;
  private errorKey?: number;
  private clearError?: NodeJS.Timeout;
  private stopWatching?: () => void;
  private checkViews?: NodeJS.Timeout;
  private checkPins?: NodeJS.Timeout;
  private pinRefresh?: Promise<void>;
  private checkingWork = false;

  constructor(
    private device: StreamDeck,
    private disconnect: () => void
  ) {}

  async start(): Promise<void> {
    this.trial = await loadTrial();
    if (!this.trial) await this.views.load();
    await Promise.all([this.voice.init(), this.trial ? undefined : this.views.refresh()]);
    if (this.closed) return;
    this.stopWatching = watchFrontApp((id) => {
      if (id !== this.app) {
        media.focusChanged();
        this.app = id;
        this.dismissPicker();
        this.repaint();
      }
    });
    if (this.trial && this.trial !== 'invalid') {
      this.book = new Arrangements(this.trial);
      try {
        await this.book.load();
      } catch {
        this.book = undefined;
        this.trial = 'invalid';
        console.error('Workspace file unavailable. Other controls remain enabled.');
      }
      const refresh = async (): Promise<void> => {
        if (this.working || this.refreshing || this.closed) return;
        this.refreshing = true;
        const [, pending] = await Promise.all([this.book!.refreshSchedule(), pendingHandoff()]);
        this.refreshing = false;
        if (!this.working) {
          this.pending = pending?.token;
          this.pendingId = pending?.id;
          this.repaint();
        }
      };
      if (this.book) {
        await refresh();
        if (this.closed) return;
        this.checkViews = setInterval(refresh, 2000);
        this.checkPins = setInterval(() => {
          if (!this.closed && !this.working && !this.pinRefresh) this.refreshPins(false);
        }, 5000);
      }
    }
    this.device.on('down', (key) => this.input(key, true));
    this.device.on('up', (key) => this.input(key, false));
    this.repaint();
  }

  /** The USB driver emits a single report in key-index order. */
  private input(index: number, down: boolean): void {
    if (index === 0 && process.env.DECK_TALK_DIAGNOSTICS === '1')
      console.log('Talk button', down ? 'down' : 'up', this.layers.layer, this.voice.state);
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
      if (this.notice && keys[this.notice.index]?.action === this.notice.action) {
        const index = this.notice.index;
        keys[index] = { ...keys[index]!, label: this.notice.label, dim: true };
      }
      if (this.errorKey !== undefined) keys[this.errorKey] = { action: 'error', label: 'Failed' };
      await Promise.all(
        keys.map(async (key, i) => {
          const signature = JSON.stringify(key);

          const drawn =
            key && key.action === this.levelAction && this.volume
              ? { ...key, label: this.volume }
              : key?.action === 'play' && this.player
                ? { ...key, label: this.player, active: this.audioFeedback === i }
                : key && this.audioFeedback === i && ['prevTrack', 'nextTrack', 'play'].includes(key.action)
                  ? { ...key, active: true }
                  : key;
          const paint = JSON.stringify(drawn);
          if (this.painted[i] === paint) return;
          const pixels = await renderKey(drawn, this.device.ICON_SIZE);
          if (this.closed) return;
          await this.device.fillKeyBuffer(i, pixels, { format: 'rgb' });
          this.rendered[i] = signature;
          this.painted[i] = paint;
        })
      );
      if (!this.closed && !this.announced && !this.dirty) {
        console.log(
          'Deck ready: 15 keys rendered. Dictation:',
          this.voice.state,
          'Work:',
          this.book?.online ?? this.views.online
        );
        this.announced = true;
      }
    }
    this.drawing = false;
  }

  /** Serialize health writes with the next explicit workspace action. Never poll AeroSpace on a timer. */
  private refreshPins(full: boolean): void {
    if (this.checkingWork) return;
    this.checkingWork = full;
    const book = this.book!;
    const task = Promise.resolve(this.pinRefresh)
      .then(() => {
        if (!this.closed) return full ? book.refresh() : book.checkBrowserPins();
      })
      .catch(() => {
        this.failed(9);
      })
      .finally(() => {
        if (this.pinRefresh === task) {
          this.pinRefresh = undefined;
          this.checkingWork = false;
        }
        this.repaint();
      });
    this.pinRefresh = task;
  }

  private down(index: number): void {
    const now = performance.now();
    clearTimeout(this.sleepTimer);
    const expanded =
      this.book &&
      this.layers.layer === 'work' &&
      modifiers[index] &&
      index !== 9 &&
      !['recording', 'processing'].includes(this.voice.state);
    if (!expanded) this.layers.down(index, now);
    else this.layers.down(-1, now);
    if (modifiers[index] && !expanded) {
      if (this.held) {
        clearTimeout(this.held.timer);
        this.held = undefined;
      }
      if (index === 9 && !this.working) {
        if (this.book) this.refreshPins(true);
        else
          void this.views
            .refresh()
            .then(() => this.repaint())
            .catch(() => this.failed(index));
      }
      if (index === 9 && this.book) {
        this.book.library = false;
        this.book.page = 0;
        this.book.detail = undefined;
      }
      this.dismissPicker();
      this.repaint();
      return;
    }
    const key = keyMap(this)[index];
    if (!key || key.action === 'error' || key.action === 'unavailable' || this.errorKey === index) return;
    if (process.env.DRY_RUN === '1' && key.action !== 'recall') return;
    // A quick modifier chord may precede the new image. Sensitive actions
    // always wait for the corresponding label to reach the device.
    const edgeForward =
      this.layers.momentary &&
      key.action === 'forward' &&
      key.token === 'com.microsoft.edgemac' &&
      index === 10 &&
      this.rendered[index] === JSON.stringify({ ...profileFor(key.token)?.home?.[0], token: key.token });
    const chord =
      this.layers.momentary &&
      [
        'tabs',
        'volDown',
        'volUp',
        'mute',
        'language',
        'prevTrack',
        'nextTrack',
        'find',
        'nextApp',
        'nextWindow',
        'newTab'
      ].includes(key.action);
    if (!chord && !edgeForward && this.rendered[index] !== JSON.stringify(key)) return;
    if (process.env.DECK_DIAGNOSTICS === '1') console.log('Deck press', index, key.action);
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
    if (key.action === 'play') {
      if (this.play) return;
      // During a previous return, the visible player is only a transient source.
      const source = this.returning
        ? this.returning.then((result) => result?.source)
        : focused().catch(() => undefined);
      const press: PlayPress = {
        index,
        since: now,
        revision: this.returning ? this.returning.then((result) => result?.revision) : media.revision,
        held: false,
        timer: setTimeout(() => {
          press.held = true;
          void this.borrowPlayer(press, source).catch(() => {
            if (this.play === press) this.failed(index);
          });
        }, holdMs)
      };
      this.play = press;
      return;
    }
    if (['prevTrack', 'nextTrack', 'mute', 'volDown', 'volUp'].includes(key.action)) {
      this.queueAudio(key.action, index, media.revision);
      return;
    }
    if (this.working) return;
    if (key.action === 'arrangement' || key.action === 'emptyPin') {
      this.pinGesture(key, index);
      return;
    }
    if (key.action === 'sleep') {
      this.sleepTimer = setTimeout(() => {
        if (!this.closed && !this.working && keyMap(this)[index]?.action === 'sleep')
          this.dispatch(key, index);
      }, 2000);
      return;
    }
    this.dispatch(key, index);
  }

  /** Consume the hold even when discovery fails. Invalidate each pending read on release. */
  private async borrowPlayer(press: PlayPress, original: Promise<WindowRef | undefined>): Promise<void> {
    const revision = await press.revision;
    if (revision === undefined) return;
    const active = () =>
      this.play === press && revision === media.revision && keyMap(this)[press.index]?.action === 'play';
    await this.audio;
    const source = await original;
    if (!source || !active()) return;
    const front = this.app;
    const player = await playingPlayer(front);
    if (!player || !active()) return;
    const target = playerWindow(await windowSnapshot(), source, front, player);
    if (!target || !active()) return;
    const ownsFocus = () =>
      media.revision === revision || (media.revision === revision + 1 && this.app === target.app);
    const entered = raiseWindow(target.id, target.pid, source, 'raise-player')
      .then(() => confirmRaise(source, target, ownsFocus, focused))
      .catch(() => false);
    // Install the return before awaiting AX. Even an immediate release must observe its result.
    press.restore = async () => {
      if (!(await entered) || !ownsFocus()) return;
      const snapshot = await windowSnapshot();
      if (!ownsFocus() || !canReturn(snapshot, target, source)) return;
      await raiseWindow(source.id, source.pid, target);
      const valid = () => ownsFocus() || (media.revision === revision + 2 && this.app === front);
      const ready = () => this.closed || this.app === front;
      if (await confirmRaise(target, source, valid, focused, ready)) return { source, revision: media.revision };
    };
  }

  /** A delayed timer must never turn a long press into a tap. Disconnect cannot send Play. */
  private releasePlay(now: number): void {
    const press = this.play;
    if (!press) return;
    this.play = undefined;
    clearTimeout(press.timer);
    if (press.held) {
      if (!press.restore) return;
      const pending = press.restore().catch(() => undefined);
      this.returning = pending;
      void pending.then(() => {
        if (this.returning === pending) this.returning = undefined;
      });
    } else if (!this.closed && now - press.since < holdMs && keyMap(this)[press.index]?.action === 'play') {
      this.queueAudio('play', press.index, press.revision);
    }
  }

  /** Serialize media actions against the foreground revision at key-down. */
  private queueAudio(action: string, index: number, origin: PlayPress['revision']): void {
    this.audio = this.audio
      .then(async () => {
        const revision = await origin;
        if (this.closed) return;
        if (revision !== media.revision && action !== 'mute') throw Error('Focus changed');
        const level = await runControl(action, this.app);
        if (this.closed) return;
        if (process.env.DECK_DIAGNOSTICS === '1') console.log('Audio complete', action, level ?? '');
        if (action !== 'mute') this.player = media.label;
        if (!level) {
          this.flashTransport(index);
          return;
        }
        this.levelAction = action;
        this.volume = level;
        clearTimeout(this.clearLevel);
        this.clearLevel = setTimeout(() => {
          this.volume = undefined;
          this.player = undefined;
          this.repaint();
        }, 1500);
        this.repaint();
      })
      .catch(() => this.failed(index));
  }

  /** Flash only the transport icon without invalidating the next tap. */
  private flashTransport(index: number): void {
    this.audioFeedback = index;
    clearTimeout(this.clearFeedback);
    this.clearFeedback = setTimeout(() => {
      this.audioFeedback = undefined;
      this.player = undefined;
      this.repaint();
    }, 500);
    this.repaint();
  }

  /** A long press consumes the tap. Cancel it if the layer changes under the finger. */
  private pinGesture(key: Key, index: number): void {
    if (this.held) return;
    const timer = setTimeout(() => {
      if (!this.held || this.closed) return;
      this.held = undefined;
      const current = keyMap(this)[index];
      if (
        this.working ||
        current?.action !== key.action ||
        key.entry !== current.entry ||
        key.slot !== current.slot
      )
        return;
      if (key.entry) this.dispatch({ ...key, action: 'editEntry' }, index);
      else this.dispatch({ ...key, action: 'pinHere' }, index);
    }, 650);
    this.held = { index, key, timer };
  }

  private dispatch(key: Key, index: number): void {
    this.working = true;
    void this.press(key, index)
      .catch(() => this.failed(index))
      .finally(() => {
        this.working = false;
        this.repaint();
      });
  }

  private failed(index: number): void {
    if (this.closed) return;
    if (process.env.DECK_DIAGNOSTICS === '1') console.log('Deck error', index);
    this.errorKey = index;
    clearTimeout(this.clearError);
    this.clearError = setTimeout(() => {
      this.errorKey = undefined;
      this.repaint();
    }, 1200);
    this.repaint();
  }

  private up(index: number): void {
    const now = performance.now();
    if (this.play?.index === index) this.releasePlay(now);
    if (index === 3 || modifiers[index]) clearTimeout(this.sleepTimer);
    if (this.held?.index === index) {
      const { key, timer } = this.held;
      this.held = undefined;
      clearTimeout(timer);
      if (!this.working && JSON.stringify(keyMap(this)[index]) === JSON.stringify(key))
        this.dispatch(key, index);
    }
    this.layers.up(index, now);
    if (index === 0 && this.speechDown !== undefined) {
      if (speechGesture(this.voice.state, 'up', now - this.speechDown) === 'stop') this.voice.stop();
      this.speechDown = undefined;
    }
    if (this.layers.layer !== 'app' && modifiers[index]) this.dismissPicker();
    this.repaint();
  }

  private async press(key: Key, index: number): Promise<void> {
    if (
      this.pinRefresh &&
      [
        'arrangement',
        'previous',
        'editEntry',
        'remember',
        'create',
        'emptyPin',
        'pinHere',
        'accept'
      ].includes(key.action)
    ) {
      await this.pinRefresh;
      if (this.closed) return;
      if (key.action === 'accept' && keyMap(this)[index]?.action !== 'accept') return;
    }
    switch (key.action) {
      case 'nextApp':
      case 'nextWindow':
        if (!(await cycle(key.action)) && !this.closed) {
          this.notice = {
            index,
            action: key.action,
            label: key.action === 'nextApp' ? 'Only app' : 'Only win'
          };
          clearTimeout(this.clearNotice);
          this.clearNotice = setTimeout(() => {
            this.notice = undefined;
            this.repaint();
          }, 1000);
        }
        return;
      case 'create':
      case 'emptyPin':
        return this.book!.edit(undefined, key.slot);
      case 'pinHere':
        if (!this.book!.data.current) return this.book!.edit(undefined, key.slot);
        return this.book!.pin(key.slot!);
      case 'editEntry':
        return this.book!.edit(key.entry!);
      case 'remember':
        if (this.book!.unlisted || !this.book!.data.current) return this.book!.edit();
        return this.book!.remember();
      case 'arrangement':
        if (key.entry) await this.book!.recall(key.entry);
        return;
      case 'previous':
        return this.book!.recall();
      case 'previewBlock':
        this.book!.detail = this.book!.detail === key.entry ? undefined : key.entry;
        return;
      case 'moreBlocks':
        this.book!.page = (this.book!.page + 1) % Math.ceil(this.book!.schedule.length / 4);
        return;
      case 'library':
        this.book!.library = !this.book!.library;
        this.book!.page = 0;
        return;
      case 'older':
      case 'newer':
        this.book!.page += key.action === 'older' ? -1 : 1;
        return;
      case 'shopping':
      case 'home':
      case 'switch':
        if (this.trial && this.trial !== 'invalid')
          this.showingTrial = await switchTrial(this.trial, key.action);
        return;
      case 'accept':
      case 'stay':
      case 'remind':
        await answerOffer(key.token!, key.action);
        this.pending = undefined;
        return;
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
        await runControl(key.action, this.app);
    }
  }

  close(): void {
    this.closed = true;
    this.releasePlay(performance.now());
    this.book?.close?.();
    clearTimeout(this.clearNotice);
    clearTimeout(this.held?.timer);
    clearTimeout(this.clearFeedback);
    clearTimeout(this.clearLevel);
    clearTimeout(this.sleepTimer);
    this.stopWatching?.();
    clearInterval(this.checkViews);
    clearInterval(this.checkPins);
    clearTimeout(this.clearError);
    this.voice.cancel();
    this.device.removeAllListeners('down');
    this.device.removeAllListeners('up');
  }
}
