#if canImport(AVFAudio)
import AVFAudio
import Foundation

/// Only the input matters. A change to the output alone (or the notification
/// for our own category change) shouldn't cut a hole in a running recording.
struct DictationInput: Equatable {
    let id: String
    let rate: Double
    let channels: Int

    var usable: Bool { !id.isEmpty && rate.isFinite && rate > 0 && channels > 0 }

    enum Action { case keep, restart, stop }

    func change(to next: Self, running: Bool, interrupted: Bool) -> Action {
        guard !interrupted, next.usable else { return .stop }
        return running && next == self ? .keep : .restart
    }
}
#endif

#if canImport(UIKit)
/// One microphone per press. Both Speech and the service follow the route
/// iOS chose after activation, including Car Audio and Bluetooth HFP.
@MainActor
final class DictationMicrophone {
    static let category = AVAudioSession.Category.record
    static let mode = AVAudioSession.Mode.default
    static let options: AVAudioSession.CategoryOptions = [.allowBluetoothHFP]

    private let session = AVAudioSession.sharedInstance()
    private var engine: AVAudioEngine?
    private var input: DictationInput?
    private var observers: [NSObjectProtocol] = []
    private var configurationObserver: NSObjectProtocol?
    private var preferredBuiltIn = false
    private let makeTap: () -> AVAudioNodeTapBlock
    private let failed: () -> Void

    init(makeTap: @escaping () -> AVAudioNodeTapBlock, failed: @escaping () -> Void) {
        self.makeTap = makeTap
        self.failed = failed
    }

    private var current: DictationInput {
        DictationInput(
            id: session.currentRoute.inputs.first?.uid ?? "",
            rate: session.sampleRate, channels: session.inputNumberOfChannels)
    }

    private var route: String {
        let ports = session.currentRoute
        return "in=\(ports.inputs.map { $0.portType.rawValue }) out=\(ports.outputs.map { $0.portType.rawValue }) "
            + "rate=\(session.sampleRate) channels=\(session.inputNumberOfChannels)"
    }

    func start() throws {
        DictationLog.note("audio before activation \(route)")
        do {
            try session.setCategory(Self.category, mode: Self.mode, options: Self.options)
            try session.setActive(true)
        } catch {
            logFailure("activation", error)
            throw error
        }
        let center = NotificationCenter.default
        observers.append(
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: nil) { [weak self] note in
                guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
                Task { @MainActor in self?.changed(interrupted: true) }
            })
        observers.append(
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: nil) { [weak self] _ in
                Task { @MainActor in self?.changed() }
            })
        do {
            try startEngine()
        } catch {
            logFailure("start", error)
            // A connected car may expose only an output, or an input
            // the engine can't open. Try the phone once for this press.
            guard let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }),
                mic.uid != current.id || !current.usable
            else {
                stop()
                throw error
            }
            do {
                try session.setPreferredInput(mic)
                preferredBuiltIn = true
                try startEngine()
            } catch {
                logFailure("built-in fallback", error)
                stop()
                throw error
            }
        }
    }

    private func startEngine() throws {
        let source = current
        guard source.usable else { throw Dictation.Failure.audio }
        let engine = AVAudioEngine()
        let node = engine.inputNode
        let hardware = node.inputFormat(forBus: 0)
        let format = node.outputFormat(forBus: 0)
        DictationLog.note("audio start \(route) hardware=\(hardware) tap=\(format)")
        guard hardware.sampleRate > 0, hardware.channelCount > 0,
            format.sampleRate > 0, format.channelCount > 0
        else { throw Dictation.Failure.audio }
        // nil follows the bus without imposing a potentially stale format.
        node.installTap(onBus: 0, bufferSize: 1024, format: nil, block: makeTap())
        do {
            engine.prepare()
            try engine.start()
        } catch {
            node.removeTap(onBus: 0)
            throw error
        }
        self.engine = engine
        input = source
        configurationObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) {
            [weak self] _ in
            // Never tear the engine down on its own notification queue.
            Task { @MainActor in self?.changed() }
        }
        DictationLog.note("audio running \(route)")
    }

    private func changed(interrupted: Bool = false) {
        guard let input, let engine else { return }
        let action = input.change(to: current, running: engine.isRunning, interrupted: interrupted)
        DictationLog.note("audio change \(action) interruption=\(interrupted) \(route)")
        switch action {
        case .keep: return
        case .restart:
            stopEngine()
            do {
                try startEngine()
                return
            } catch {
                logFailure("restart", error)
            }
        case .stop: break
        }
        failed()
    }

    private func logFailure(_ phase: String, _ error: Error) {
        let error = error as NSError
        DictationLog.note("audio \(phase) failed \(error.domain) \(error.code) \(route)")
    }

    private func stopEngine() {
        guard let engine else { return }
        if let configurationObserver {
            NotificationCenter.default.removeObserver(configurationObserver)
            self.configurationObserver = nil
        }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
        input = nil
    }

    func stop() {
        stopEngine()
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        if preferredBuiltIn { try? session.setPreferredInput(nil) }
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
}
#endif
