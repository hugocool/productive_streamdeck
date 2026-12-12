import AppKit

enum Mode: String, Decodable { case new, edit }
enum Icon: String, Codable, CaseIterable {
    case home, shopping, code, calendar, music, chat, book, work, star, globe

    var symbol: String {
        switch self {
        case .home: "house"
        case .shopping: "cart"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .calendar: "calendar"
        case .music: "music.note"
        case .chat: "bubble.left"
        case .book: "book"
        case .work: "briefcase"
        case .star: "star"
        case .globe: "globe"
        }
    }
}

struct Choice: Encodable {
    let name: String
    let icon: Icon
    let slot: Int
    let empty: Bool
}

struct Request: Decodable {
    static let maxLength = 9
    static let slots = -1...3
    let mode: Mode
    let name: String
    let icon: Icon
    let slot: Int
    let pins: [String?]
    let displays: [String]
    let shared: Bool
    var partialShop: Bool? = nil
    var canCapture: Bool? = nil

    /// Return a complete selection only when the form is valid.
    func choice(_ name: String, _ icon: Icon, _ slot: Int, empty: Bool) -> Choice? {
        let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.slots.contains(slot), (1...Self.maxLength).contains(label.count),
              label.rangeOfCharacter(from: .newlines) == nil else { return nil }
        if mode == .new && canCapture == false && !empty { return nil }
        return Choice(name: label, icon: icon, slot: slot, empty: mode == .new && empty)
    }

    /// Identify a pin this action will displace.
    func replacement(_ selected: Int) -> String? {
        guard pins.indices.contains(selected), mode == .new || selected != slot else { return nil }
        return pins[selected]
    }
}

/// Exercise the wire format and selection rules without starting AppKit.
func selfTest() throws -> Bool {
    let fixture = """
        {"mode":"new","name":"","icon":"code","slot":0,"pins":["Desk",null,null,"Mail"],
         "displays":["Left","Center","Right"],"shared":true}
        """
    let new = try JSONDecoder().decode(Request.self, from: Data(fixture.utf8))
    var partial = new
    partial.partialShop = true
    guard partial.choice("Desk", .code, 1, empty: false)?.empty == false else { return false }
    partial.canCapture = false
    guard partial.choice("Desk", .code, 1, empty: false) == nil,
          partial.choice("Desk", .code, 1, empty: true)?.empty == true else { return false }
    let label = "👩🏿‍💻12345678"
    guard let choice = new.choice(" \(label) ", .shopping, 3, empty: true) else { return false }
    let wire = try JSONSerialization.jsonObject(with: JSONEncoder().encode(choice)) as? [String: Any]
    let edit = Request(mode: .edit, name: "Desk", icon: .home, slot: 0,
                       pins: new.pins, displays: new.displays, shared: false)
    return wire?["name"] as? String == label && wire?["icon"] as? String == "shopping"
        && wire?["slot"] as? Int == 3 && wire?["empty"] as? Bool == true
        && new.choice(label + "9", .work, 0, empty: true) == nil
        && new.choice(" ", .work, 0, empty: false) == nil
        && new.choice("Book", .book, 4, empty: false) == nil
        && new.choice("Edit", .code, -1, empty: false)?.empty == false
        && new.replacement(0) == "Desk" && new.replacement(1) == nil
        && edit.replacement(-1) == nil && edit.replacement(0) == nil && edit.replacement(3) == "Mail"
        && edit.choice("Shop", .shopping, -1, empty: true)?.empty == false
}

if CommandLine.arguments.last == "--self-test" {
    guard try selfTest() else {
        fputs("Workspace selection contract failed\n", stderr)
        exit(1)
    }
    print("Workspace selection contract passed")
    exit(0)
}

/// A one-shot form. The controller owns every change to the deck and workspaces.
@MainActor
final class WorkspaceDialog: NSObject, NSTextFieldDelegate, NSWindowDelegate {
    private let request: Request
    private let panel = NSPanel(contentRect: .zero, styleMask: [.titled, .closable],
                                backing: .buffered, defer: true)
    private let name = NSTextField()
    private let count = NSTextField(labelWithString: "")
    private let icons = NSSegmentedControl()
    private let pin = NSSegmentedControl()
    private let layout = NSSegmentedControl()
    private let guidance = NSTextField(wrappingLabelWithString: "")
    private let pinHint = NSTextField(labelWithString: "")
    private let save = NSButton()
    private let width: CGFloat = 396

    /// Keep a stable snapshot throughout editing.
    init(_ request: Request) {
        self.request = request
    }

    private var selection: Choice? {
        guard Icon.allCases.indices.contains(icons.selectedSegment) else { return nil }
        return request.choice(name.stringValue, Icon.allCases[icons.selectedSegment],
                              pin.selectedSegment - 1, empty: layout.selectedSegment == 1)
    }

    /// Build a heading with optionally right-aligned secondary content.
    private func heading(_ title: String, trailing: NSView? = nil) -> NSView {
        let label = NSTextField(labelWithString: title)
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        guard let trailing else { return label }
        let row = NSStackView(views: [label, NSView(), trailing])
        row.widthAnchor.constraint(equalToConstant: width).isActive = true
        return row
    }

    /// Set up a single-selection row with keyboard navigation and VoiceOver labels.
    private func configure(_ control: NSSegmentedControl, _ title: String,
                           labels: [String], selected: Int) {
        control.segmentCount = labels.count
        control.trackingMode = .selectOne
        control.controlSize = .large
        control.segmentDistribution = control === pin ? .fillProportionally : .fillEqually
        control.setAccessibilityLabel(title)
        for (index, label) in labels.enumerated() {
            if control === icons,
               let image = NSImage(systemSymbolName: Icon.allCases[index].symbol,
                                   accessibilityDescription: label) {
                control.setImage(image, forSegment: index)
            } else {
                control.setLabel(label, forSegment: index)
            }
            control.setToolTip(label, forSegment: index)
        }
        control.selectedSegment = selected
        control.target = self
        control.action = #selector(update)
        control.widthAnchor.constraint(equalToConstant: width).isActive = true
    }

    /// Keep the name counter, pin warning and live workspace description in sync.
    @objc private func update() {
        let length = name.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).count
        count.stringValue = "\(length) / \(Request.maxLength)"
        count.textColor = length > Request.maxLength ? .systemRed : .secondaryLabelColor
        save.isEnabled = selection != nil
        let slot = pin.selectedSegment - 1
        if let old = request.replacement(slot) {
            pinHint.stringValue = "Unpins “\(old)” from key \(slot + 1). It stays saved."
            pinHint.textColor = .labelColor
        } else {
            pinHint.stringValue = slot < 0 ? "Available in the Work library." : "Tap key \(slot + 1) in the middle row to return here."
            pinHint.textColor = .secondaryLabelColor
        }
        pin.setAccessibilityHelp(pinHint.stringValue)

        guard request.mode == .new else { return }
        let n = request.displays.count
        let monitors = n == 1 ? "1 monitor" : "\(n) monitors"
        if layout.selectedSegment == 1 {
            guidance.stringValue = request.canCapture == false
                ? "Shop’s window setup changed. You can still create an empty workspace and switch to it later."
                : "Create a blank workspace across \(monitors). Your current windows stay in view until you switch."
        } else if request.partialShop == true {
            guidance.stringValue = "Saves all three desktops, including visible Shop windows with all their tabs. macOS fullscreen Spaces stay separate."
        } else if request.shared {
            guidance.stringValue = "Shares the live layout on \(monitors) with another workspace. Changes appear in both."
        } else {
            guidance.stringValue = "Links the live desktops on \(monitors). macOS fullscreen Spaces stay separate."
        }
        layout.setAccessibilityHelp(guidance.stringValue)
    }

    /// Validate changes during typing and pasting, without interrupting text composition.
    func controlTextDidChange(_ obj: Notification) {
        update()
    }

    /// End the modal session only for a valid selection.
    @objc private func submit() {
        if selection != nil { NSApp.stopModal(withCode: .OK) }
    }

    /// Treat Escape and the Cancel button identically.
    @objc private func cancel() {
        NSApp.stopModal(withCode: .cancel)
    }

    /// The title bar close control is another cancel path.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        cancel()
        return false
    }

    /// Supply standard field editor commands for a command-line AppKit process.
    private func installMenu() {
        let bar = NSMenu()
        let edit = NSMenu(title: "Edit")
        bar.addItem(withTitle: "Edit", action: nil, keyEquivalent: "").submenu = edit
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        NSApp.mainMenu = bar
    }

    /// Present on the active Space, using AppKit's preferred control sizes.
    func run() -> Choice? {
        installMenu()
        let creating = request.mode == .new
        panel.delegate = self
        panel.title = creating ? "New workspace" : "Edit workspace"
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.isFloatingPanel = true
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]

        name.controlSize = .large
        name.font = .systemFont(ofSize: 16)
        name.usesSingleLineMode = true
        name.stringValue = request.name
        name.placeholderString = "Workspace name"
        name.setAccessibilityLabel("Workspace name, up to 9 characters")
        name.widthAnchor.constraint(equalToConstant: width).isActive = true
        name.delegate = self
        name.target = self
        name.action = #selector(submit)
        count.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)

        configure(icons, "Icon", labels: Icon.allCases.map { $0.rawValue.capitalized },
                  selected: Icon.allCases.firstIndex(of: request.icon) ?? 0)
        configure(pin, "Pin to Stream Deck", labels: ["Unpinned", "1", "2", "3", "4"],
                  selected: request.slot + 1)
        pinHint.font = .systemFont(ofSize: 12)
        pinHint.lineBreakMode = .byTruncatingTail
        pinHint.widthAnchor.constraint(equalToConstant: width).isActive = true

        let form = NSStackView()
        form.orientation = .vertical
        form.alignment = .leading
        form.spacing = 7
        form.edgeInsets = NSEdgeInsets(top: 18, left: 22, bottom: 20, right: 22)
        form.addArrangedSubview(heading("Name", trailing: count))
        form.addArrangedSubview(name)
        form.setCustomSpacing(16, after: name)
        form.addArrangedSubview(heading("Icon"))
        form.addArrangedSubview(icons)
        form.setCustomSpacing(16, after: icons)
        if creating {
            configure(layout, "Layout", labels: ["Save current", "Start empty"], selected: request.canCapture == false ? 1 : 0)
            layout.setEnabled(request.canCapture != false, forSegment: 0)
            layout.toolTip = request.displays.joined(separator: " · ")
            guidance.font = .systemFont(ofSize: 12)
            guidance.textColor = .secondaryLabelColor
            guidance.widthAnchor.constraint(equalToConstant: width).isActive = true
            guidance.heightAnchor.constraint(equalToConstant: 48).isActive = true
            form.addArrangedSubview(heading("Layout"))
            form.addArrangedSubview(layout)
            form.addArrangedSubview(guidance)
            form.setCustomSpacing(12, after: guidance)
        }
        form.addArrangedSubview(heading("Pin to Stream Deck"))
        form.addArrangedSubview(pin)
        form.addArrangedSubview(pinHint)
        form.setCustomSpacing(18, after: pinHint)

        save.title = creating ? "Create" : "Save"
        save.bezelStyle = .rounded
        save.target = self
        save.action = #selector(submit)
        save.keyEquivalent = "\r"
        let dismiss = NSButton(title: "Cancel", target: self, action: #selector(cancel))
        dismiss.keyEquivalent = "\u{1B}"
        let buttons = NSStackView(views: [NSView(), dismiss, save])
        buttons.widthAnchor.constraint(equalToConstant: width).isActive = true
        form.addArrangedSubview(buttons)
        update()

        panel.setContentSize(form.fittingSize)
        panel.contentView = form
        panel.center()
        panel.initialFirstResponder = name
        if #available(macOS 14.0, *) { NSApp.activate() }
        else { NSApp.activate(ignoringOtherApps: true) }
        panel.makeKeyAndOrderFront(nil)
        name.selectText(nil)
        defer { panel.orderOut(nil) }
        return NSApp.runModal(for: panel) == .OK ? selection : nil
    }
}

guard CommandLine.arguments.count == 2,
      let request = try? JSONDecoder().decode(Request.self, from: Data(CommandLine.arguments[1].utf8)),
      request.pins.count == 4, Request.slots.contains(request.slot) else {
    fputs("Invalid workspace dialog request\n", stderr)
    exit(2)
}
try MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.finishLaunching()
    if let choice = WorkspaceDialog(request).run() {
        FileHandle.standardOutput.write(try JSONEncoder().encode(choice))
    }
}
