import sharp from 'sharp';
import { Key } from './keyMap';

const icons: Record<string, string> = {
  nextApp: 'M2 3h7v7H2zM13 3h7v7h-7zM2 14h7v7H2zM13 17h9m-4-4 4 4-4 4',
  nextWindow: 'M2 6h16v14H2zM6 3h15v12M2 10h16M7 15h7m-3-3 3 3-3 3',
  commands: 'M3 4h18v16H3zM6 9l4 3-4 3M12 15h6',
  filter: 'M2 4h20l-8 9v6l-4 2v-8z',
  calendar: 'M3 5h18v16H3zM7 2v6M17 2v6M3 10h18M8 14h2M14 14h2M8 17h2',
  code: 'M7 6l-5 6 5 6M17 6l5 6-5 6M14 3l-4 18',
  music: 'M9 17V5l12-3v12M9 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M21 14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  chat: 'M3 4h18v13H9l-6 4zM7 9h10M7 13h6',
  book: 'M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  plus: 'M4 12h16M12 4v16',
  pin: 'M7 3h10M9 3v6l-4 5h14l-4-5V3M12 14v7',
  edit: 'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  dictate: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6',
  home: 'M2 11l10-9 10 9M5 10v11h5v-7h4v7h5V10',
  stay: 'M6 4v16M18 4v16',
  remind: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  accept: 'M3 15v6h18v-6M12 3v13M7 11l5-5 5-5',
  shopping: 'M4 8h16l1 13H3zM8 10V6a4 4 0 0 1 8 0v4',
  stash: 'M3 15v6h18v-6M12 3v13M7 11l5 5 5-5',
  pop: 'M3 15v6h18v-6M12 16V3M7 8l5-5 5 5',
  switch: 'M3 7h18l-5-5M21 17H3l5 5',
  search: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  play: 'M4 4v16l10-8zM17 5v14M21 5v14',
  dim: 'M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0M9 12h6M12 2v1M12 21v1M2 12h1M21 12h1M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  bright:
    'M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0M9 12h6M12 9v6M12 1v2M12 21v2M1 12h2M21 12h2M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2',
  sleep: 'M21 15A10 10 0 0 1 9 3a10 10 0 1 0 12 12Z',
  system: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zM13 10h4v4h-4zM7 16h4v4H7z',
  work: 'M2 6h8l2 3h10v11H2zM3 6V4h7l2 2h9',
  app: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  tabs: 'M3 7h14v14H3zM7 3h14v14M3 11h14',
  back: 'M21 12H3m8-8-8 8 8 8',
  forward: 'M3 12h18m-8-8 8 8-8 8',
  prevTab: 'M3 5h18v15H3zM3 9h18M14 12l-3 3 3 3',
  nextTab: 'M3 5h18v15H3zM3 9h18M10 12l3 3-3 3',
  newTab: 'M3 5h18v15H3zM3 9h18M12 12v5M9.5 14.5h5',
  prevTrack: 'M5 4v16M20 5v14L8 12z',
  nextTrack: 'M19 4v16M4 5v14l12-7z',
  camera: 'M2 6h13v12H2zM15 10l7-4v12l-7-4',
  language: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  save: 'M4 3h12l5 5v13H4zM8 3v7h8V3M8 21v-7h9v7',
  recall: 'M2 4h20v14H2zM12 18v3M8 21h8M9 4v14',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  cancel: 'M5 5l14 14M5 19 19 5',
  exit: 'M10 6l-6 6 6 6M4 12h11q6 0 6 7',
  error: 'M12 3 2 21h20zM12 9v5M12 17v.4'
};
const speaker = 'M3 9h4l6-5v16l-6-5H3z';
icons.volUp = speaker + 'M16 12h6M19 9v6';
icons.volDown = speaker + 'M16 12h6';
icons.mute = speaker + 'M16 9l6 6m-6 0 6-6';
icons.mic = icons.dictate;
icons.prevPage = icons.back;
icons.nextPage = icons.forward;
icons.find = 'M3 4h18v16H3zM14 11a3 3 0 1 1-6 0 3 3 0 1 1 6 0M14 14l3 3';
icons.retry = icons.refresh;

/** Keep private titles out of markup and bound every label at key resolution. */
function escapeLabel(text: string): string {
  return Array.from(text, (char) => {
    const point = char.codePointAt(0)!;
    return point < 32 || point === 65534 || point === 65535 ? ' ' : '&#' + point + ';';
  }).join('');
}

export async function renderKey(key: Key | null, size: number): Promise<Buffer> {
  if (!key) return Buffer.alloc(size * size * 3);
  const modifier = ['system', 'work', 'app'].includes(key.action);
  const recording = key.action === 'dictate' && key.active;
  const bg = recording ? '#b52432' : key.active ? '#a4f5c5' : modifier ? '#24394d' : '#101820';
  const fg = key.dim ? '#8898a6' : key.active && !recording ? '#10211f' : '#f5f8ff';
  const accent = key.active || key.dim ? fg : modifier ? '#91d6ff' : '#afedda';
  const label = escapeLabel(
    Array.from(key.label)
      .slice(0, key.number ? 32 : 9)
      .join('')
      .trim()
  );
  const badge = key.pinned
    ? '<path transform="translate(53 3) scale(.61)" d="' +
      icons.pin +
      '" fill="none" stroke="' +
      accent +
      '" stroke-width="2.2" stroke-linecap="round"/>'
    : '';
  const glyph = key.stamp
    ? '<text x="36" y="29" fill="#ffcf77" font-size="18">' +
      escapeLabel(key.stamp) +
      '</text><path d="M22 39h28" stroke="#ad8539" stroke-width="2"/>'
    : key.number
      ? '<text x="36" y="21" font-size="16" fill="' + accent + '">' + key.number + '</text>'
      : '<path transform="translate(20 8) scale(1.33)" d="' +
        icons[key.icon ?? key.action] +
        '" stroke="' +
        accent +
        '" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
  const content = key.number
    ? ''
    : '<text x="36" y="59" font-size="' + (key.label.length > 8 ? 12 : 13) + '">' + label + '</text>';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 72 72">' +
    '<rect width="72" height="72" fill="' +
    bg +
    '"/><g text-anchor="middle" font-family="Helvetica Neue, sans-serif" font-weight="bold" font-size="13" fill="' +
    fg +
    '">' +
    (key.offered
      ? '<rect x="1.5" y="1.5" rx="6" width="69" height="69" fill="none" stroke="#ffcf77" stroke-width="3"/>'
      : '') +
    badge +
    glyph +
    content +
    '</g></svg>';
  const image = sharp(Buffer.from(svg)).resize(size, size);
  if (key.number && label) {
    // Let Pango wrap the title by glyph width, then crop to the two visible lines.
    const text = '<span foreground="' + fg + '">' + label + '</span>';
    const title = await sharp({
      text: {
        text,
        font: 'Helvetica Neue Bold 13',
        width: 66,
        align: 'centre',
        wrap: 'word-char',
        rgba: true
      }
    })
      .png()
      .toBuffer({ resolveWithObject: true })
      .catch(() => null);
    if (!title) return image.removeAlpha().raw().toBuffer();
    const height = Math.min(title.info.height, 30);
    const input = await sharp(title.data)
      .extract({ left: 0, top: 0, width: title.info.width, height })
      .resize({ width: size - 4, height: Math.round(size * 0.45), fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    image.composite([
      {
        input: input.data,
        left: Math.floor((size - input.info.width) / 2),
        top: Math.floor(size * 0.64 - input.info.height / 2)
      }
    ]);
  }
  return image.removeAlpha().raw().toBuffer();
}
