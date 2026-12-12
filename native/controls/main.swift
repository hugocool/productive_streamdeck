import AppKit
import Carbon.HIToolbox

// Foreground observation never activates an app or requests event-posting privileges.
let args = CommandLine.arguments
if args.count == 2, args[1] == "watch" {
    let workspace = NSWorkspace.shared
    func publish() {
        print(workspace.frontmostApplication?.bundleIdentifier ?? "")
        fflush(stdout)
    }
    let observer = workspace.notificationCenter.addObserver(
        forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { _ in publish() }
    let owner = DispatchSource.makeProcessSource(identifier: getppid(), eventMask: .exit, queue: .main)
    owner.setEventHandler { exit(0) }
    owner.resume()
    publish()
    RunLoop.main.run()
    workspace.notificationCenter.removeObserver(observer)
    exit(0)
}

let front = NSWorkspace.shared.frontmostApplication
if args.count == 2, args[1] == "front" {
    print(front?.bundleIdentifier ?? "")
    exit(0)
}

/// Only collect layer-zero geometry and process identities. A parked
/// AeroSpace window can have a tiny sliver on an active display.
struct VisibleWindow: Encodable {
    let id: CGWindowID
    let pid: pid_t
    let app: String
    let x, y: CGFloat
}

func visibleWindows() -> [VisibleWindow] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 32)
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(32, &ids, &count) == .success,
          let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                kCGNullWindowID) as? [[String: Any]]
    else { exit(1) }
    let displays = ids.prefix(Int(count)).map { CGDisplayBounds($0) }
    let result = rows.compactMap { row -> VisibleWindow? in
        guard row["kCGWindowLayer"] as? Int == 0,
              let id = row["kCGWindowNumber"] as? CGWindowID,
              let pid = row["kCGWindowOwnerPID"] as? pid_t,
              let owner = NSRunningApplication(processIdentifier: pid),
              owner.activationPolicy == .regular, !owner.isHidden,
              let bundle = owner.bundleIdentifier, bundle != "com.bitwarden.desktop",
              let bounds = row["kCGWindowBounds"] as? NSDictionary,
              let box = CGRect(dictionaryRepresentation: bounds),
              displays.contains(where: {
                  let overlap = $0.intersection(box)
                  return !overlap.isNull && overlap.width >= 64 && overlap.height >= 48
              }) else { return nil }
        return VisibleWindow(id: id, pid: pid, app: bundle, x: box.minX, y: box.minY)
    }
    return result
}

if args.count == 2, args[1] == "visible" {
    FileHandle.standardOutput.write(try JSONEncoder().encode(visibleWindows()))
    exit(0)
}

/// Raise only a currently visible, authenticated window. Never activate an
/// app by name, unminimize a window, or ask a workspace manager to switch.
if args.count == 6, args[1] == "raise" || args[1] == "raise-player" {
    typealias WindowNumber = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    guard let source = CGWindowID(args[2]), let sourcePID = pid_t(args[3]),
          let target = CGWindowID(args[4]), let pid = pid_t(args[5]),
          source != target, front?.processIdentifier == sourcePID,
          let symbol = dlsym(dlopen(nil, RTLD_NOW), "_AXUIElementGetWindow") else { exit(1) }
    let getID = unsafeBitCast(symbol, to: WindowNumber.self)
    func matches(_ item: AXUIElement, _ id: CGWindowID) -> Bool {
        var current: CGWindowID = 0
        return getID(item, &current) == .success && id == current
    }
    let owner = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(owner, 0.3)
    var list: CFTypeRef?
    guard AXUIElementCopyAttributeValue(owner, kAXWindowsAttribute as CFString, &list) == .success,
          let windows = list as? [AXUIElement],
          // Other AX windows (including minimized ones) could own the media session.
          args[1] != "raise-player" || windows.count == 1,
          let item = windows.first(where: { matches($0, target) })
    else { exit(1) }
    let visible = visibleWindows()
    let origin = AXUIElementCreateApplication(sourcePID)
    AXUIElementSetMessagingTimeout(origin, 0.25)
    var focus: CFTypeRef?
    guard visible.contains(where: { $0.id == source && $0.pid == sourcePID }),
          visible.contains(where: { $0.id == target && $0.pid == pid }),
          AXUIElementCopyAttributeValue(origin, kAXFocusedWindowAttribute as CFString, &focus) == .success,
          let focus, matches(focus as! AXUIElement, source),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == sourcePID,
          AXUIElementPerformAction(item, kAXRaiseAction as CFString) == .success else { exit(1) }
    exit(0)
}

/// Read the native focused window identity without accessing its title or contents.
/// Native full-screen windows can remain focused while AeroSpace reports no focus.
if args.count == 2, args[1] == "focused" {
    typealias WindowNumber = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    guard let application = front, application.bundleIdentifier != "com.apple.loginwindow",
          let symbol = dlsym(dlopen(nil, RTLD_NOW), "_AXUIElementGetWindow") else { exit(1) }
    var item: CFTypeRef?
    let ax = AXUIElementCreateApplication(application.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 0.4)
    guard AXUIElementCopyAttributeValue(ax, kAXFocusedWindowAttribute as CFString, &item) == .success,
          let item else { exit(1) }
    var id: CGWindowID = 0
    guard unsafeBitCast(symbol, to: WindowNumber.self)(item as! AXUIElement, &id) == .success,
          id != 0 else { exit(1) }
    print("{\"window-id\":\(id),\"app-pid\":\(application.processIdentifier)}")
    exit(0)
}

/// Read only accessibility identifiers, command equivalents and enabled state.
func edgeAttribute(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, key as CFString, &value) == .success else { return nil }
    return value
}

/// Browser menus may contain user history. Never read menu titles or URLs.
func edgeChildren(_ node: AXUIElement) -> [AXUIElement] {
    edgeAttribute(node, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

/// Resolve the exact command equivalent, including the absence of Command for Control-Tab.
func matchesEdgeCommand(_ item: AXUIElement, _ command: String) -> Bool {
    guard let flags = edgeAttribute(item, "AXMenuItemCmdModifiers") as? Int else { return false }
    let character = edgeAttribute(item, "AXMenuItemCmdChar") as? String
    switch command {
    case "prevTab", "nextTab":
        // AX modifier bits: no Command (8), Control (4), optional Shift (1).
        guard flags == (command == "prevTab" ? 13 : 12) else { return false }
        return character == "\t" || edgeAttribute(item, "AXMenuItemCmdVirtualKey") as? Int == kVK_Tab
    case "find": return flags == 0 && (character == "F" || character == "f")
    case "newTab": return flags == 0 && (character == "T" || character == "t")
    case "back": return flags == 0 && character == "["
    case "forward": return flags == 0 && character == "]"
    default: return false
    }
}

/// A shortcut must be unique and enabled in the same foreground process and window at dispatch.
func pressEdgeCommand(_ command: String, _ app: NSRunningApplication) -> Bool {
    guard app.bundleIdentifier == "com.microsoft.edgemac", app.isActive, AXIsProcessTrusted() else { return false }
    let owner = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(owner, 0.3)
    guard let window = edgeAttribute(owner, kAXFocusedWindowAttribute),
          let bar = edgeAttribute(owner, kAXMenuBarAttribute),
          CFGetTypeID(bar) == AXUIElementGetTypeID() else { return false }
    var matches: [AXUIElement] = []
    func scan(_ menu: AXUIElement, nested: Bool) {
        for item in edgeChildren(menu) {
            if matchesEdgeCommand(item, command), edgeAttribute(item, kAXEnabledAttribute) as? Bool == true {
                matches.append(item)
            }
            if !nested && command == "find" {
                for child in edgeChildren(item) { scan(child, nested: true) }
            }
        }
    }
    for group in edgeChildren(bar as! AXUIElement) {
        for menu in edgeChildren(group) { scan(menu, nested: false) }
    }
    guard matches.count == 1, let latest = edgeAttribute(owner, kAXFocusedWindowAttribute),
          CFEqual(window, latest), app.isActive,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else { return false }
    return AXUIElementPerformAction(matches[0], kAXPressAction as CFString) == .success
}

if args.count == 4, args[3] == "menu" {
    guard let app = front, app.bundleIdentifier == args[2], pressEdgeCommand(args[1], app) else { exit(8) }
    exit(0)
}

guard args.count == 3 else { exit(1) }
let action = args[1]
let expected = args[2]

/// Use the display driver for hardware brightness. Each connected display
/// keeps its own relative level. Resolve these private symbols at runtime.
func changeBrightness(by delta: Float) -> Bool {
    typealias Read = @convention(c) (UInt32, UnsafeMutablePointer<Float>) -> Int32
    typealias Write = @convention(c) (UInt32, Float) -> Int32
    guard let library = dlopen("/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices", RTLD_LAZY)
    else { return false }
    defer { dlclose(library) }
    guard let getter = dlsym(library, "DisplayServicesGetBrightness"),
          let setter = dlsym(library, "DisplayServicesSetBrightness") else { return false }
    let read = unsafeBitCast(getter, to: Read.self)
    let write = unsafeBitCast(setter, to: Write.self)
    var displays = [CGDirectDisplayID](repeating: 0, count: 32)
    var count: UInt32 = 0
    guard CGGetOnlineDisplayList(32, &displays, &count) == .success else { return false }
    var changed = false
    for display in displays.prefix(Int(count)) {
        var current: Float = 0
        guard read(display, &current) == 0, current.isFinite else { continue }
        let next = min(1, max(0, current + delta))
        if write(display, next) == 0 { changed = true }
    }
    return changed
}

if action == "bright" || action == "dim" {
    exit(changeBrightness(by: action == "bright" ? 0.0625 : -0.0625) ? 0 : 5)
}
guard CGPreflightPostEventAccess() else { exit(1) }

/// Spotlight's process can be active without presenting the search window.
enum SpotlightState { case hidden, visible, focused }

func spotlightState() -> SpotlightState {
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Spotlight").first,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
          windows.contains(where: { $0["kCGWindowOwnerPID"] as? pid_t == app.processIdentifier })
    else { return .hidden }
    var element: CFTypeRef?
    let system = AXUIElementCreateSystemWide()
    guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &element) == .success,
          let element else { return .visible }
    let field = element as! AXUIElement
    var pid: pid_t = 0
    var subrole: CFTypeRef?
    let focused = AXUIElementGetPid(field, &pid) == .success && pid == app.processIdentifier
        && AXUIElementCopyAttributeValue(field, kAXSubroleAttribute as CFString, &subrole) == .success
        && subrole as? String == kAXSearchFieldSubrole
    return focused ? .focused : .visible
}

/// Never send Command-Space when the user has disabled or reassigned it.
func hasSpotlightShortcut() -> Bool {
    let prefs = UserDefaults.standard.persistentDomain(forName: "com.apple.symbolichotkeys")
    guard let keys = prefs?["AppleSymbolicHotKeys"] as? [String: Any],
          let shortcut = keys["64"] as? [String: Any] else { return true }
    guard shortcut["enabled"] as? Bool == true,
          let value = shortcut["value"] as? [String: Any],
          let params = value["parameters"] as? [Int], params.count == 3 else { return false }
    return params[1] == kVK_Space && params[2] == Int(CGEventFlags.maskCommand.rawValue)
}

if action == "spotlight" {
    guard let bundle = front?.bundleIdentifier, bundle != "com.apple.loginwindow",
          AXIsProcessTrusted(), hasSpotlightShortcut() else { exit(6) }
    // A visible panel may still be animating or exposing AX controls.
    // The global shortcut is a toggle, so never post it in that state.
    for _ in 0..<18 {
        let state = spotlightState()
        if state == .focused { exit(0) }
        if state == .hidden { break }
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
    }
    guard spotlightState() == .hidden else { exit(7) }
    for down in [true, false] {
        guard let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(kVK_Space), keyDown: down)
        else { exit(2) }
        event.flags = .maskCommand
        event.post(tap: .cghidEventTap)
    }
    for _ in 0..<40 {
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        if spotlightState() == .focused { exit(0) }
    }
    exit(7)
}

/// macOS consumer keys (ev_keymap.h) are global, including on external audio outputs.
func postMedia(_ key: Int) {
    for phase in [0xA, 0xB] {
        let flags = NSEvent.ModifierFlags(rawValue: UInt(phase << 8))
        guard let event = NSEvent.otherEvent(
            with: .systemDefined, location: .zero, modifierFlags: flags, timestamp: 0,
            windowNumber: 0, context: nil, subtype: 8,
            data1: (key << 16) | (phase << 8), data2: -1
        )?.cgEvent else { exit(2) }
        event.post(tap: .cghidEventTap)
    }
}

/// Post directly to the captured PID. A background app never gets activated.
func postKey(_ code: Int, _ flags: CGEventFlags) {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: false)
    else { exit(2) }
    down.flags = flags
    up.flags = flags
    guard let target = front, target.bundleIdentifier == expected,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier
    else { exit(3) }
    down.postToPid(target.processIdentifier)
    up.postToPid(target.processIdentifier)
}

let editor = expected == "com.microsoft.VSCode" || expected == "com.microsoft.VSCodeInsiders"
switch action {
case "play": postMedia(16)
case "nextTrack": postMedia(17)
case "prevTrack": postMedia(18)
case "back": postKey(kVK_ANSI_LeftBracket, .maskCommand)
case "forward": postKey(kVK_ANSI_RightBracket, .maskCommand)
case "newTab": postKey(kVK_ANSI_T, .maskCommand)
case "cmdK": postKey(kVK_ANSI_K, .maskCommand)
case "location": postKey(kVK_ANSI_L, .maskCommand)
case "slackSearch": postKey(kVK_ANSI_G, .maskCommand)
case "claudeSearch": postKey(kVK_ANSI_K, [.maskCommand, .maskShift])
case "threads", "goDate": postKey(kVK_ANSI_T, [.maskCommand, .maskShift])
case "chatSearch": postKey(kVK_ANSI_F, [.maskCommand, .maskAlternate])
case "palette": postKey(kVK_ANSI_P, [.maskCommand, .maskShift])
case "files": postKey(kVK_ANSI_P, .maskCommand)
case "shortcuts": postKey(kVK_ANSI_Slash, .maskCommand)
case "today": postKey(kVK_ANSI_T, .maskCommand)
case "goFolder": postKey(kVK_ANSI_G, [.maskCommand, .maskShift])
case "goPage": postKey(kVK_ANSI_G, [.maskCommand, .maskAlternate])
case "find": postKey(kVK_ANSI_F, .maskCommand)
case "prevTab":
    if editor { postKey(kVK_LeftArrow, [.maskCommand, .maskAlternate]) }
    else { postKey(kVK_Tab, [.maskControl, .maskShift]) }
case "nextTab":
    if editor { postKey(kVK_RightArrow, [.maskCommand, .maskAlternate]) }
    else { postKey(kVK_Tab, .maskControl) }
case "mic": postKey(expected == "us.zoom.xos" ? kVK_ANSI_A : kVK_ANSI_M, [.maskCommand, .maskShift])
case "camera": postKey(expected == "us.zoom.xos" ? kVK_ANSI_V : kVK_ANSI_O, [.maskCommand, .maskShift])
default: exit(4)
}
