import AppKit
import AVFoundation
import Speech
import Carbon.HIToolbox

enum SpeechFailure: Error {
    case unavailable, noTarget, cancelled, audio, empty, protected, moved, noInsert
}

private let locales = ["EN": Locale(identifier: "en_US"), "NL": Locale(identifier: "nl_NL")]

/// Pin the original control without reading its contents or using the clipboard.
struct TextTarget {
    let element: AXUIElement
    let pid: pid_t

    /// A native full-screen Electron window may expose focus only through its process.
    static func focused(prepare: Bool = false) throws -> TextTarget {
        guard let app = NSWorkspace.shared.frontmostApplication,
              let bundle = app.bundleIdentifier else { throw SpeechFailure.noTarget }
        guard bundle != "com.bitwarden.desktop", bundle != "com.apple.loginwindow",
              !IsSecureEventInputEnabled() else { throw SpeechFailure.protected }
        let pid = app.processIdentifier
        let process = AXUIElementCreateApplication(pid)
        let desktop = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(desktop, 0.15)
        AXUIElementSetMessagingTimeout(process, 0.25)
        var firstField: AXUIElement?
        var window: CFTypeRef?
        AXUIElementCopyAttributeValue(process, kAXFocusedWindowAttribute as CFString, &window)
        for attempt in 0..<(prepare ? 10 : 1) {
            if let window {
                var current: CFTypeRef?
                guard AXUIElementCopyAttributeValue(process, kAXFocusedWindowAttribute as CFString, &current) == .success,
                      let current, CFEqual(current, window) else { throw SpeechFailure.moved }
            }
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
                throw SpeechFailure.moved
            }
            for source in [desktop, process] {
                var value: CFTypeRef?
                guard AXUIElementCopyAttributeValue(source, kAXFocusedUIElementAttribute as CFString, &value) == .success,
                      let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { continue }
                let element = value as! AXUIElement
                var owner: pid_t = 0
                guard AXUIElementGetPid(element, &owner) == .success, owner == pid else {
                    throw SpeechFailure.moved
                }
                var subrole: CFTypeRef?
                let status = AXUIElementCopyAttributeValue(element, kAXSubroleAttribute as CFString, &subrole)
                guard status == .success || status == .attributeUnsupported || status == .noValue,
                      subrole as? String != (kAXSecureTextFieldSubrole as String),
                      !IsSecureEventInputEnabled() else { throw SpeechFailure.protected }
                var role: CFTypeRef?
                AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role)
                // A desktop wrapper can hide the real text control exposed by the app.
                guard let role = role as? String,
                      ["AXTextArea", "AXTextField", "AXComboBox"].contains(role) else { continue }
                if let firstField, !CFEqual(firstField, element) { throw SpeechFailure.moved }
                firstField = element
                var editable = DarwinBoolean(false)
                if AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &editable) == .success,
                   editable.boolValue {
                    return TextTarget(element: element, pid: pid)
                }
                break
            }
            if !prepare { break }
            if attempt == 0 {
                var supported = DarwinBoolean(false)
                let key = "AXManualAccessibility" as CFString
                if AXUIElementIsAttributeSettable(process, key, &supported) == .success && supported.boolValue {
                    AXUIElementSetAttributeValue(process, key, kCFBooleanTrue)
                }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        throw SpeechFailure.noTarget
    }

    /// Reject changes of application, field or secure-input state before insertion.
    func check() throws {
        let current = try Self.focused()
        guard current.pid == pid, CFEqual(element, current.element),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              !IsSecureEventInputEnabled() else { throw SpeechFailure.moved }
    }

    /// Inspect only selection offsets. Never fetch the user's text.
    func selection() -> CFRange? {
        var value: CFTypeRef?
        var range = CFRange()
        guard AXUIElementCopyAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, &value) == .success,
              let value, CFGetTypeID(value) == AXValueGetTypeID(),
              AXValueGetValue(value as! AXValue, .cfRange, &range), range.location >= 0 else { return nil }
        return range
    }

    /// VS Code may claim a successful AX write while ignoring it in its web view.
    var needsKeyboard: Bool {
        let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
        return ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders"].contains(bundle)
    }

    /// Reject an unavailable input route before starting audio capture.
    func prepareInsertion() throws {
        try check()
        guard selection() != nil, !needsKeyboard || CGPreflightPostEventAccess()
        else { throw SpeechFailure.noInsert }
    }

    /// Recheck the process's actual control before each event, including while
    /// switching between two editor windows in the same process.
    func checkEditor() throws {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.15)
        var current: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &current) == .success,
              let current, CFEqual(current, element),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              !IsSecureEventInputEnabled() else { throw SpeechFailure.moved }
    }

    /// Unicode events are addressed only to the pinned process. No Return key.
    func typeText(_ text: String, start: CFRange) throws {
        guard CGPreflightPostEventAccess() else { throw SpeechFailure.noInsert }
        let source = CGEventSource(stateID: .privateState)
        let input = text.map { Array(($0.isNewline ? " " : String($0)).utf16) }
        guard input.allSatisfy({ $0.count <= 20 }) else { throw SpeechFailure.noInsert }
        var expected = start.location
        for units in input {
            try checkEditor()
            for down in [true, false] {
                guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
                else { throw SpeechFailure.noInsert }
                event.flags = []
                event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                event.postToPid(pid)
            }
            expected += units.count
        }
        try confirmChange(expected: expected)
    }

    /// Confirm the full UTF-16 advance. Never replay a partial or delayed edit.
    func confirmChange(expected: Int) throws {
        for _ in 0..<12 {
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
            try check()
            if let end = selection(), end.location == expected && end.length == 0 { return }
        }
        throw SpeechFailure.noInsert
    }

    func insert(_ text: String) throws {
        try check()
        guard let start = selection() else { throw SpeechFailure.noInsert }
        if needsKeyboard {
            try typeText(text, start: start)
            return
        }
        guard AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, text as CFString) == .success
        else { throw SpeechFailure.noTarget }
        try confirmChange(expected: start.location + text.utf16.count)
    }

}

/// Convert each tap buffer before Core Audio reuses its memory.
func feed(_ input: AVAudioPCMBuffer, through converter: AVAudioConverter,
          into stream: AsyncStream<AnalyzerInput>.Continuation) throws {
    let format = converter.outputFormat
    let frames = ceil(Double(input.frameLength) * format.sampleRate / input.format.sampleRate)
    guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames) + 32)
    else { throw SpeechFailure.audio }
    var supplied = false
    var error: NSError?
    let status = converter.convert(to: output, error: &error) { _, flag in
        if supplied {
            flag.pointee = .noDataNow
            return nil
        }
        supplied = true
        flag.pointee = .haveData
        return input
    }
    guard status != .error else { throw SpeechFailure.audio }
    if output.frameLength > 0 { stream.yield(AnalyzerInput(buffer: output)) }
}

func transcribe(_ locale: Locale, file: AVAudioFile?) async throws -> String {
    let module = DictationTranscriber(locale: locale, preset: .longDictation)
    let analyzer = SpeechAnalyzer(modules: [module])
    let engine = AVAudioEngine()
    let source = file?.processingFormat ?? engine.inputNode.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0,
          let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
          let converter = AVAudioConverter(from: source, to: format) else { throw SpeechFailure.audio }
    let inputs = AsyncStream<AnalyzerInput>.makeStream()
    let transcript = Task {
        var result = ""
        for try await part in module.results where part.isFinal {
            result += String(part.text.characters)
        }
        return result
    }
    try await analyzer.start(inputSequence: inputs.stream)
    if let file {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: 1024) else { throw SpeechFailure.audio }
        while file.framePosition < file.length {
            try file.read(into: buffer, frameCount: 1024)
            try feed(buffer, through: converter, into: inputs.continuation)
        }
    } else {
        engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: source) { buffer, _ in
            do { try feed(buffer, through: converter, into: inputs.continuation) }
            catch { exit(14) }
        }
        do { try engine.start() } catch { throw SpeechFailure.audio }
        FileHandle.standardOutput.write(Data([1]))
        let command = await Task.detached { readLine() }.value
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        guard command == "stop" else { throw SpeechFailure.cancelled }
    }
    // A hard stop immediately after a syllable can clip the last word. Give the
    // decoder a silent tail without holding the microphone open any longer.
    let frames = AVAudioFrameCount(format.sampleRate * 0.4)
    guard let tail = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { throw SpeechFailure.audio }
    tail.frameLength = frames
    for channel in UnsafeMutableAudioBufferListPointer(tail.mutableAudioBufferList) {
        if let data = channel.mData { memset(data, 0, Int(channel.mDataByteSize)) }
    }
    inputs.continuation.yield(AnalyzerInput(buffer: tail))
    inputs.continuation.finish()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    let result = try await transcript.value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !result.isEmpty else { throw SpeechFailure.empty }
    return result
}

@main
struct Dictation {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        // Pin the destination before starting any asynchronous model queries.
        let live = args.count == 1 && (locales[args[0]] != nil || args == ["--check-target"])
        let target = live ? Result { try TextTarget.focused(prepare: true) } : nil
        let installed = await DictationTranscriber.installedLocales
        let available = locales.values.allSatisfy { locale in
            installed.contains { $0.identifier == locale.identifier }
        }
        let trusted = AXIsProcessTrusted()
        let microphone = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        if args == ["--probe"] {
            print("Local English + Dutch: \(available), microphone: \(microphone), accessibility: \(trusted)")
            exit(available && trusted && microphone ? 0 : 1)
        }
        if args == ["--authorize"] {
            let allowed = await AVCaptureDevice.requestAccess(for: .audio)
            exit(allowed ? 0 : 1)
        }
        do {
            if args == ["--check-target"] {
                guard let target else { throw SpeechFailure.noTarget }
                try target.get().prepareInsertion()
                print("Editable field verified")
                return
            }
            guard available, let key = args.first, let locale = locales[key] else { throw SpeechFailure.unavailable }
            if args.count == 3 && args[1] == "--file" {
                let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[2]))
                print(try await transcribe(locale, file: file))
                return
            }
            guard let target, trusted, microphone else { throw SpeechFailure.unavailable }
            let field = try target.get()
            try field.prepareInsertion()
            let text = try await transcribe(locale, file: nil)
            try field.insert(text)
        } catch SpeechFailure.noTarget {
            exit(10)
        } catch SpeechFailure.protected {
            exit(11)
        } catch SpeechFailure.moved {
            exit(12)
        } catch SpeechFailure.empty {
            exit(13)
        } catch SpeechFailure.audio {
            exit(14)
        } catch SpeechFailure.noInsert {
            exit(15)
        } catch {
            exit(1)
        }
    }
}
