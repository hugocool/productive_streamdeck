// Local scripting only. Never inspect media titles, tabs, URLs or document content.
ObjC.import('AppKit');

function run(args) {
  const sources = ['com.spotify.client', 'com.apple.Music', 'org.videolan.vlc'];
  const rows = [];
  for (const id of sources) {
    if (args.length && args[0] !== id) continue;
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);
    if (Number(apps.count) !== 1) continue;
    const pid = Number(apps.firstObject.processIdentifier);
    const app = Application(pid);
    const vlc = id === 'org.videolan.vlc';
    if (!args.length) {
      try {
        const state = vlc ? (app.playing() ? 'playing' : 'paused') : app.playerState();
        if (state === 'playing' || state === 'paused') rows.push({ id, pid, playing: state === 'playing' });
      } catch {
        // An unavailable scripting bridge cannot supply a direct session.
      }
      continue;
    }
    if (args.length !== 3 || Number(args[1]) !== pid) throw Error('Player changed');
    const action = args[2];
    if (action === 'volDown' || action === 'volUp') {
      const read = () => (vlc ? app.audioVolume() : app.soundVolume());
      const level = Number(read());
      if (!Number.isFinite(level) || level < 0 || level > (vlc ? 512 : 100))
        throw Error('Volume unavailable');
      const step = vlc ? 8 : 3;
      const next =
        action === 'volDown'
          ? Math.max(0, level - step)
          : Math.min(Math.max(level, vlc ? 256 : 100), level + step);
      if (vlc) app.audioVolume = next;
      else app.soundVolume = next;
      delay(0.1);
      const actual = Number(read());
      if (!Number.isFinite(actual)) throw Error('Missing volume');
      return Math.round(vlc ? (actual * 100) / 256 : actual) + '%';
    }
    if (action === 'play') vlc ? app.play() : app.playpause();
    else if (action === 'nextTrack') vlc ? app.next() : app.nextTrack();
    else if (action === 'prevTrack') vlc ? app.previous() : app.previousTrack();
    else throw Error('Invalid media action');
    return 'sent';
  }
  if (args.length) throw Error('Player no longer available');
  return JSON.stringify(rows);
}
