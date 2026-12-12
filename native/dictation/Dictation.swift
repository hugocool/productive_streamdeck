import AppKit
import AVFoundation
import Speech

enum SpeechFailure: Error {
    case unavailable, noTarget, cancelled, audio, empty
}

private let locales = ["EN": Locale(identifier: "en_US"), "NL": Locale(identifier: "nl_NL")]

/// Keep an AX reference to the original field. Never paste through the global clipboard.
struct TextTarget {
    let element: AXUIElement

    static func focused() throws -> TextTarget {
        let desktop = AXUIElementCreateSystemWide()
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(desktop, kAXFocusedUIElementAttribute as CFString, &value) == .success,
              let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { throw SpeechFailure.noTarget }
        let element = value as! AXUIElement
        var subrole: CFTypeRef?
        AXUIElementCopyAttributeValue(element, kAXSubroleAttribute as CFString, &subrole)
        var editable = DarwinBoolean(false)
        guard subrole as? String != (kAXSecureTextFieldSubrole as String),
              AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &editable) == .success,
              editable.boolValue else { throw SpeechFailure.noTarget }
        return TextTarget(element: element)
    }

    func insert(_ text: String) throws {
        guard CFEqual(element, try Self.focused().element),
              AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, text as CFString) == .success
        else { throw SpeechFailure.noTarget }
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
            catch { exit(2) }
        }
        try engine.start()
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
        let target = args.count == 1 && locales[args[0]] != nil ? try? TextTarget.focused() : nil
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
            guard available, let key = args.first, let locale = locales[key] else { throw SpeechFailure.unavailable }
            if args.count == 3 && args[1] == "--file" {
                let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[2]))
                print(try await transcribe(locale, file: file))
                return
            }
            guard let target, trusted, microphone else { throw SpeechFailure.unavailable }
            let text = try await transcribe(locale, file: nil)
            try target.insert(text)
        } catch {
            exit(1)
        }
    }
}
