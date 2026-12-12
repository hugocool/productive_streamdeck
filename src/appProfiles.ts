/** A profile contains only actions the focused application understands. */
export type AppCommand = { action: string; label: string; icon: string };
type Profile = { name: string; row: AppCommand[]; home?: AppCommand[]; extra?: AppCommand };

/** Keep visual vocabulary independent of the app's key equivalent. */
function command(action: string, label: string, icon = 'find'): AppCommand {
  return { action, label, icon };
}
const find = command('find', 'Find');
const search = command('find', 'Search');
const palette = command('cmdK', 'Commands', 'commands');
const newTab = command('newTab', 'New tab', 'newTab');
const tabs = [command('prevTab', 'Prev tab', 'prevTab'), command('nextTab', 'Next tab', 'nextTab')];
const browser = [find, command('forward', 'Forward', 'forward'), ...tabs];
const history = [command('back', 'Back', 'back'), ...browser.slice(1)];
const editor = [find, command('palette', 'Commands', 'commands'), ...tabs];
const files = command('files', 'Files', 'work');
const apps = new Map<string, Profile>([
  [
    'com.microsoft.edgemac',
    {
      name: 'Edge',
      row: [command('forward', 'Forward', 'forward'), find, ...tabs],
      home: [command('back', 'Back', 'back'), command('newTab', 'Search', 'globe'), ...tabs],
      extra: newTab
    }
  ],
  ['com.google.Chrome', { name: 'Chrome', row: browser, home: history, extra: newTab }],
  ['com.apple.Safari', { name: 'Safari', row: browser, home: history, extra: newTab }],
  ['com.microsoft.VSCode', { name: 'VS Code', row: editor, extra: files }],
  ['com.microsoft.VSCodeInsiders', { name: 'Insiders', row: editor, extra: files }],
  [
    'com.spotify.client',
    { name: 'Spotify', row: [command('location', 'Search'), command('find', 'Filter', 'filter')] }
  ],
  [
    'com.tinyspeck.slackmacgap',
    {
      name: 'Slack',
      row: [
        command('slackSearch', 'Search'),
        command('cmdK', 'Switch', 'switch'),
        command('threads', 'Threads', 'chat')
      ]
    }
  ],
  ['com.ableton.live', { name: 'Live', row: [search] }],
  ['net.whatsapp.WhatsApp', { name: 'WhatsApp', row: [search, command('chatSearch', 'Find chat', 'chat')] }],
  ['com.TickTick.task.mac', { name: 'TickTick', row: [search, palette] }],
  ['com.openai.codex', { name: 'ChatGPT', row: [find, command('shortcuts', 'Shortcuts', 'commands')] }],
  ['com.anthropic.claudefordesktop', { name: 'Claude', row: [command('claudeSearch', 'Search'), palette] }],
  ['com.cron.electron', { name: 'N. Cal', row: [palette] }],
  ['com.readdle.smartemail-Mac', { name: 'Spark', row: [search] }],
  [
    'com.figma.Desktop',
    { name: 'Figma', row: [find, command('cmdK', 'Actions', 'commands')], extra: newTab }
  ],
  ['com.apple.finder', { name: 'Finder', row: [find, command('goFolder', 'Folder', 'work')], extra: newTab }],
  [
    'com.apple.iCal',
    {
      name: 'Calendar',
      row: [find, command('today', 'Today', 'calendar'), command('goDate', 'Go to', 'calendar')]
    }
  ],
  [
    'com.readdle.PDFExpert-Mac',
    { name: 'PDF', row: [find, command('goPage', 'Page', 'book')], extra: newTab }
  ],
  ['TeXShop', { name: 'TeXShop', row: [find, command('location', 'Line', 'code')] }],
  ['com.apple.Terminal', { name: 'Terminal', row: [find], extra: newTab }]
]);

/** Unknown bundle IDs deliberately have no local shortcuts. */
export function profileFor(app: string): Profile | undefined {
  return apps.get(app);
}
