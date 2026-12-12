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
