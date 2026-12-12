import { join } from 'node:path';

export type Player = { id: string; pid: number; playing: boolean; commands?: number[] };
type Send = (path: string, args: string[]) => Promise<string>;
const helper = process.arch === 'arm64' ? '/opt/homebrew/bin/media-control' : '/usr/local/bin/media-control';
const script = join(__dirname, '..', 'native', 'controls', 'player.js');
const labels = new Map([
  ['com.spotify.client', 'Spotify'],
  ['com.apple.Music', 'Music'],
  ['org.videolan.vlc', 'VLC']
]);
const sessionLabels = new Map([
  ['com.microsoft.edgemac', 'Edge'],
  ['com.google.Chrome', 'Chrome'],
  ['com.apple.Safari', 'Safari'],
  ['com.apple.TV', 'TV'],
  ['com.apple.podcasts', 'Podcasts']
]);
const transport = {
  play: ['toggle-play-pause', 2],
  prevTrack: ['previous-track', 5],
  nextTrack: ['next-track', 4]
} as const;

/** A restarted app cannot inherit a paused session. */
function same(a: Player, b?: Player): boolean {
  return a.id === b?.id && a.pid === b.pid;
}

/** Preserve a deliberate pause while still in the player. A stale paused tab
 * never beats another app that is actually playing. */
export function selectPlayer(
  rows: Player[],
  front: string,
  last?: Player,
  system?: Player,
  paused?: Player
): Player | undefined {
  const live = rows.filter((r) => r.playing);
  const focused = live.find((r) => r.id === front);
  if (focused) return focused;
  const resume = rows.find((r) => r.id === front && same(r, paused) && !r.playing);
  return (
    resume ??
    live.find((r) => same(r, last)) ??
    live.find((r) => same(r, system)) ??
    live[0] ??
    rows.find((r) => same(r, last)) ??
    system
  );
}

/** Immediately discard all media metadata except identity, state and command IDs. */
async function nowPlaying(send: Send, app?: string): Promise<Player | undefined> {
  const args = ['get', '--no-artwork', '--allow-missing-title'];
  if (app) args.push('--bundle-id=' + app);
  const data = await send(helper, args);
  if (!data) return;
  const parsed = JSON.parse(data);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const row = list.find((r) => r?.playing === true) ?? list[0];
  const id = row?.parentApplicationBundleIdentifier || row?.bundleIdentifier;
  if (
    !row ||
    typeof id !== 'string' ||
    !Number.isSafeInteger(row.processIdentifier) ||
    typeof row.playing !== 'boolean'
  )
    return;
  return {
    id,
    pid: row.processIdentifier,
    playing: row.playing,
    commands: row.supportedCommands
      ?.filter((x: { enabled: boolean }) => x.enabled)
      .map((x: { id: number }) => x.id)
  };
}

/** Resolve local and Connect sessions concurrently. Only the selected player identity and capabilities reach the controller. */
export async function players(
  front: string,
  send: Send,
  last?: Player,
  paused?: Player
): Promise<Player | undefined> {
  const ids = [...new Set([front, last?.id])].filter((id): id is string => !!id && !labels.has(id));
  const [system, direct, ...extras] = await Promise.all([
    nowPlaying(send),
    send('/usr/bin/osascript', ['-l', 'JavaScript', script]).then((s) => JSON.parse(s) as Player[]),
    ...ids.map((id) => nowPlaying(send, id))
  ]);
  const rows = [...direct];
  for (const row of [system, ...extras]) if (row && !rows.some((r) => same(r, row))) rows.push(row);
  return selectPlayer(rows, front, last, system, paused);
}

/** Direct commands are PID guarded. System transport requires matching
 * Now Playing ownership and support immediately before dispatch. */
export async function mediaAction(
  action: string,
  target: Player,
  read: () => Promise<Player | undefined>,
  send: Send
): Promise<string | void> {
  const label = labels.get(target.id);
  if (label) {
    const response = await send('/usr/bin/osascript', [
      '-l',
      'JavaScript',
      script,
      target.id,
      String(target.pid),
      action
    ]);
    if (response === 'sent') return;
    if (!response) throw Error('No volume response');
    return response;
  }
  const current = await read();
  const [command, id] = transport[action as keyof typeof transport];
  if (!current || !same(current, target) || !current.commands?.includes(id))
    throw Error('Media session changed or unsupported');
  await send(helper, [command]);
}

export class MediaRouter {
  private last?: Player;
  label?: string;
  private paused?: Player;
  private generation = 0;

  /** A pause belongs only to the uninterrupted foreground session. */
  focusChanged(): void {
    this.generation++;
    this.paused = undefined;
  }

  get revision(): number {
    return this.generation;
  }

  /** Read only active sessions. A paused resume preference applies to taps alone. */
  async playing(front: string, send: Send): Promise<Player | undefined> {
    const target = await players(front, send, this.last);
    return target?.playing ? target : undefined;
  }

  /** One queue in LayerDeck serializes discovery, control and feedback. */
  async control(
    action: string,
    front: string,
    send: Send,
    systemVolume: () => Promise<string>
  ): Promise<string | void> {
    const volume = action === 'volDown' || action === 'volUp';
    const revision = this.generation;
    const target = await players(front, send, this.last, this.paused);
    if (revision !== this.generation) throw Error('Focus changed');
    if (!target && !volume) throw Error('No media session');
    let response: string | void;
    if (volume && (!target || !labels.has(target.id))) {
      response = 'Mac ' + (await systemVolume());
    } else {
      response = await mediaAction(
        action,
        target!,
        async () => {
          const current = await nowPlaying(send);
          return revision === this.generation ? current : undefined;
        },
        send
      );
    }
    if (action === 'play') {
      this.paused =
        target?.playing && target.id === front && this.generation === revision ? target : undefined;
    } else if (target?.playing) this.paused = undefined;
    this.last = target;
    this.label = target ? (labels.get(target.id) ?? sessionLabels.get(target.id) ?? 'Media') : 'Mac';
    return response;
  }
}
