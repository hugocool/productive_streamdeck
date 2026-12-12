import { ChildProcess, execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

export type DictationState = 'unavailable' | 'idle' | 'recording' | 'processing' | 'error';

/** One microphone session at a time. Audio and transcripts stay inside the helper. */
export class Dictation {
  private listening = false;
  failure?: string;
  private phase: DictationState = 'unavailable';
  private locale: 'EN' | 'NL' = 'EN';
  private session?: ChildProcess;
  private deadline?: NodeJS.Timeout;

  constructor(
    private readonly onChange: () => void,
    private readonly helper = join(__dirname, '..', 'build', 'dictation')
  ) {}

  get ready(): boolean {
    return this.listening;
  }
  get state(): DictationState {
    return this.phase;
  }
  get language(): 'EN' | 'NL' {
    return this.locale;
  }

  private setState(state: DictationState): void {
    if (state !== 'recording') this.listening = false;
    this.phase = state;
    if (process.env.DECK_TALK_DIAGNOSTICS === '1') console.log('Talk', state, this.failure ?? '');
    this.onChange();
  }

  /** Probe installed models and permissions without opening a microphone. */
  async init(): Promise<void> {
    if (this.session) return;
    try {
      await promisify(execFile)(this.helper, ['--probe'], { timeout: 8000 });
      if (!this.session) this.setState('idle');
    } catch {
      if (!this.session) this.setState('unavailable');
    }
  }

  toggleLanguage(): void {
    if (this.session) return;
    this.locale = this.locale === 'EN' ? 'NL' : 'EN';
    this.onChange();
  }

  start(): void {
    if (this.session || this.phase === 'unavailable') return;
    this.failure = undefined;
    const child = spawn(this.helper, [this.locale], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.session = child;
    const finish = (state: DictationState) => {
      if (this.session !== child) return;
      clearTimeout(this.deadline);
      this.session = undefined;
      this.setState(state);
    };
    // The only data from a live session is a single microphone-ready signal.
    child.stdout.once('data', () => {
      if (this.session !== child || this.phase !== 'recording') return;
      this.listening = true;
      if (process.env.DECK_TALK_DIAGNOSTICS === '1') console.log('Talk mic ready');
      this.onChange();
    });
    child.once('error', () => finish('error'));
    child.stdin.once('error', () => {
      child.kill();
      finish('error');
    });
    child.once('close', (code, signal) => {
      if (process.env.DECK_TALK_DIAGNOSTICS === '1') console.log('Talk exit', code, signal);
      if (this.session !== child) return;
      const reasons: Record<number, string> = {
        10: 'No field',
        11: 'Protected',
        12: 'Moved',
        13: 'No speech',
        14: 'Mic error',
        15: 'No insert'
      };
      this.failure = reasons[code ?? -1];
      finish(code === 0 ? 'idle' : 'error');
    });
    this.deadline = setTimeout(() => this.stop(), 120_000);
    this.setState('recording');
  }

  stop(): void {
    if (this.phase !== 'recording' || !this.session) return;
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => this.session?.kill(), 15_000);
    this.session.stdin?.end('stop\n');
    this.setState('processing');
  }

  /** A disconnect or shutdown discards pending text. */
  cancel(): void {
    if (!this.session) return;
    clearTimeout(this.deadline);
    this.session.kill();
    this.session = undefined;
    this.setState('idle');
  }
}
