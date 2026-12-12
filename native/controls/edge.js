// JavaScript for Automation. Resolve the specific process, including separate Edge profiles.
ObjC.import('AppKit');

function frontEdgePid() {
  const app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (!app || ObjC.unwrap(app.bundleIdentifier) !== 'com.microsoft.edgemac') {
    throw new Error('Edge is not focused');
  }
  return Number(app.processIdentifier);
}

function run(args) {
  const pid = frontEdgePid();
  const edge = Application(pid);
  const id = String(edge.windows[0].id());
  const windowId = pid + ':' + id;
  const win = edge.windows.byId(id);

  function checkTarget() {
    if (frontEdgePid() !== pid || String(edge.windows[0].id()) !== id) {
      throw new Error('Window changed');
    }
  }

  if (args.length === 0) {
    // Bulk property reads avoid one round-trip per tab.
    const ids = win.tabs.id().map(String);
    const titles = win.tabs.title();
    const activeId = String(win.activeTab.id());
    if (titles.length !== ids.length || JSON.stringify(ids) !== JSON.stringify(win.tabs.id().map(String))) {
      throw new Error('Tabs changed');
    }
    checkTarget();
    return JSON.stringify({
      windowId, activeId,
      tabs: ids.map((tabId, index) => ({ id: tabId, title: titles[index] || '' }))
    });
  }

  if (args.length !== 2 || windowId !== args[0]) throw new Error('Stale picker');
  const index = win.tabs.id().map(String).indexOf(args[1]);
  if (index < 0) throw new Error('Tab closed');
  checkTarget();
  win.activeTabIndex = index + 1;
}
