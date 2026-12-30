#if canImport(UIKit) && canImport(HappyCallsCore)
import AVFoundation
import CryptoKit
import Foundation
import HappyCallsCore
import HappyCore
import HappyCrypto
import os

/// A call's media on the phone: the microphone through voice processing
/// (echo cancellation, noise suppression), encoded to AAC-LC on the hardware
/// encoder, sealed with happy-calls-frame-v1 and published over MoQ by the
/// calls core; every listed peer's voice opened, decoded and mixed into one
/// source node. A port of the desktop's `callMedia.ts`, and it matches its
/// catalog and frames: the recorder plays both alike.
///
/// The relay connection redials on its own; the microphone failing leaves
/// the call listening, and `microphoneRetry` asks for it again. State lives
/// on `queue`; the mixer and meters are behind locks the audio threads take.
public final class HappyCallMediaEngine: HappyCallMedia, @unchecked Sendable {
    /// Sets the engine as every call's media. Once, at launch.
    public static func install() {
        HappyCallMediaFactory.install { session, events in
            try await HappyCallMediaEngine.open(session, events)
        }
    }

    /// The track and rendition name of this participant's voice, as the desktop's.
    static let audioTrack = "audio"
    /// A level above which a voice counts as speaking, and how long it keeps counting after.
    static let speakingLevel: Float = 0.04
    static let speakingHold: TimeInterval = 0.4
    /// How long without a frame before a peer no longer counts as heard.
    static let heardHold: TimeInterval = 1

    /// The engine whose call holds the audio session, for CallKit's activation.
    private static let current = OSAllocatedUnfairLock<HappyCallMediaEngine?>(initialState: nil)

    private let session: HappyCallWire.Session
    private let events: HappyCallMediaEvents
    private let queue = DispatchQueue(label: "happy.calls.media", qos: .userInteractive)
    private let relay: CallRelay
    private let mixer = HappyCallMixer()
    private let meters = OSAllocatedUnfairLock(initialState: Meters())
    private let counts = OSAllocatedUnfairLock(initialState: HappyCallsStore.MediaStats())
    private let mutedFlag = OSAllocatedUnfairLock(initialState: false)

    // On `queue`.
    private var audio: AVAudioEngine?
    private var capture: Capture?
    private var microphoneWanted = true
    private var peers: [String: Peer] = [:]
    private var closed = false
    private var audioLease: VoiceConnectionLifetime.Lease?
    private var observers: [NSObjectProtocol] = []
    private var heardTimer: DispatchSourceTimer?
    #if DEBUG
    /// A trial's stand-in for the microphone: a 440 Hz tone (`HappyCallsTrial`).
    nonisolated(unsafe) static var tone = false
    /// Every peer's voice as it is decoded, for a trial to keep.
    nonisolated(unsafe) static var heard: (@Sendable (String, [Float]) -> Void)?
    private var toneTimer: DispatchSourceTimer?
    #endif
    /// Samples sent since the media opened: every frame's timestamp, as the desktop counts it.
    private let samplesSent = OSAllocatedUnfairLock<UInt64>(initialState: 0)
    private let senderKey: SymmetricKey

    struct Meters {
        var me = HappyCallMeter()
        var peers: [String: HappyCallMeter] = [:]
    }

    struct Peer {
        var opener: CallFrameOpener?
        var decoder: HappyCallDecoder?
        var lastFrame: TimeInterval = 0
        var reported: HappyCallsStore.PeerMedia?
    }

    static func open(_ session: HappyCallWire.Session, _ events: HappyCallMediaEvents) async throws -> any HappyCallMedia {
        #if DEBUG
        let microphone = tone ? true : await AVAudioApplication.requestRecordPermission()
        #else
        let microphone = await AVAudioApplication.requestRecordPermission()
        #endif
        let engine = try HappyCallMediaEngine(session: session, events: events)
        do {
            engine.audioLease = try await CallController.shared.takeAudioForHappyCall()
        } catch {
            engine.relay.close()
            throw error
        }
        engine.queue.async { engine.begin(microphone: microphone) }
        return engine
    }

    private init(session: HappyCallWire.Session, events: HappyCallMediaEvents) throws {
        self.session = session
        self.events = events
        senderKey = CallFrameCrypto.senderKey(callKey: session.key, participantId: session.participantId, track: Self.audioTrack)
        let listener = Listener()
        let publish = session.publish ?? session.namespace + "/" + session.participantId
        do {
            relay = try CallRelay(dial: Self.dial(session.relay), namespace: session.namespace, publish: publish, listener: listener)
        } catch {
            throw HappyCallsError.media("Call audio couldn't start.")
        }
        listener.engine = self
        let catalog = audioCatalogJson(track: Self.audioTrack, codec: "mp4a.40.2", sampleRate: UInt32(HappyCallCodec.sampleRate), channels: 1,
                                       bitrate: HappyCallCodec.aacBitrate, description: HappyCallCodec.audioSpecificConfig, warmupMs: nil,
                                       encryption: CallFrameCrypto.scheme)
        try? relay.catalogUpdate(json: catalog)
    }

    static func dial(_ relay: HappyCallWire.Relay) -> RelayDial {
        RelayDial(url: relay.url, token: relay.token, protocols: relay.protocols, fingerprints: [])
    }

    /// CallKit activated the audio session: the engine starts again if it stopped.
    public static func audioSessionActivated() {
        guard let engine = current.withLock({ $0 }) else { return }
        engine.queue.async {
            guard !engine.closed, engine.audio?.isRunning != true else { return }
            engine.audioBuild()
        }
    }

    // MARK: HappyCallMedia

    public func relayUpdate(_ relay: HappyCallWire.Relay) {
        queue.async { [self] in
            guard !closed else { return }
            try? self.relay.update(dial: Self.dial(relay))
        }
    }

    public func participantsUpdate(_ peers: [String: String]) {
        queue.async { [self] in
            guard !closed else { return }
            relay.peersUpdate(peers: peers)
        }
    }

    public func mutedUpdate(_ muted: Bool) {
        mutedFlag.withLock { $0 = muted }
        if muted, meters.withLock({ $0.me.silence() }) { events.selfSpeaking(false) }
    }

    public func microphoneRetry() {
        queue.async { [self] in
            guard !closed else { return }
            Task {
                let allowed = await AVAudioApplication.requestRecordPermission()
                self.queue.async {
                    guard !self.closed else { return }
                    self.microphoneWanted = allowed
                    if !allowed {
                        self.events.microphone(.unavailable(AppLocalization.text.native_happyCalls_micOff))
                        return
                    }
                    self.events.microphone(.opening)
                    self.audioBuild()
                }
            }
        }
    }

    public func level(_ participantId: String?) -> Float {
        meters.withLock { meters in
            guard let participantId else { return meters.me.level }
            return meters.peers[participantId]?.level ?? 0
        }
    }

    public func stats() -> HappyCallsStore.MediaStats {
        counts.withLock { $0 }
    }

    public func close() {
        queue.sync {
            guard !closed else { return }
            closed = true
            Self.current.withLock { if $0 === self { $0 = nil } }
            heardTimer?.cancel()
            heardTimer = nil
            for observer in observers { NotificationCenter.default.removeObserver(observer) }
            observers = []
            audioStop()
            relay.close()
            peers = [:]
            mixer.removeAll()
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            if let lease = audioLease {
                audioLease = nil
                Task { @MainActor in
                    lease.finish()
                    CallController.shared.happyCallEnded()
                }
            }
        }
    }

    // MARK: Audio

    private func begin(microphone: Bool) {
        guard !closed else { return }
        Self.current.withLock { $0 = self }
        microphoneWanted = microphone
        if !microphone { events.microphone(.unavailable(AppLocalization.text.native_happyCalls_micOff)) }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { [weak self] note in
            guard let self, let changed = note.object as? AVAudioEngine else { return }
            self.queue.async { if !self.closed, changed === self.audio { self.audioBuild() } }
        })
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
            let ended = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.ended.rawValue
            guard let self, ended else { return }
            self.queue.async { if !self.closed { self.audioBuild() } }
        })
        observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil) { [weak self] _ in
            guard let self else { return }
            self.queue.async { if !self.closed { self.audioBuild() } }
        })
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
        timer.setEventHandler { [weak self] in self?.heardCheck() }
        timer.resume()
        heardTimer = timer
        audioBuild()
    }

    /// Builds the audio graph again from nothing: with the microphone where
    /// it is wanted and opens, else playback alone and the microphone said
    /// unavailable.
    private func audioBuild() {
        audioStop()
        let audioSession = AVAudioSession.sharedInstance()
        do {
            try audioSession.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
            try audioSession.setPreferredSampleRate(HappyCallCodec.sampleRate)
            try audioSession.setPreferredIOBufferDuration(0.02)
            // CallKit activates it for a call it reported; elsewhere this does.
            try? audioSession.setActive(true)
        } catch {
            HappyCallMediaLog.note("audio session \(error)")
        }
        if microphoneWanted {
            do {
                try audioStart(microphone: true)
                events.microphone(.on)
                return
            } catch {
                HappyCallMediaLog.note("microphone \(error)")
                audioStop()
                events.microphone(.unavailable(AppLocalization.text.native_happyCalls_micUnavailable))
            }
        }
        do {
            try audioStart(microphone: false)
        } catch {
            HappyCallMediaLog.note("playback \(error)")
            audioStop()
        }
    }

    private func audioStart(microphone: Bool) throws {
        let engine = AVAudioEngine()
        let playback = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: HappyCallCodec.sampleRate, channels: 1, interleaved: false)!
        let mixer = self.mixer
        let source = AVAudioSourceNode(format: playback) { _, _, frames, buffers in
            let list = UnsafeMutableAudioBufferListPointer(buffers)
            guard let first = list.first, let data = first.mData else { return noErr }
            mixer.render(into: data.assumingMemoryBound(to: Float.self), frames: Int(frames))
            for extra in list.dropFirst() {
                if let target = extra.mData { target.copyMemory(from: data, byteCount: Int(frames) * MemoryLayout<Float>.size) }
            }
            return noErr
        }
        engine.attach(source)
        engine.connect(source, to: engine.mainMixerNode, format: playback)
        #if DEBUG
        if microphone, Self.tone {
            try toneStart()
            audio = engine
            engine.prepare()
            try engine.start()
            return
        }
        #endif
        if microphone {
            let input = engine.inputNode
            try input.setVoiceProcessingEnabled(true)
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw HappyCallCodec.Failure(what: "No microphone input", status: -1) }
            let capture = try Capture(from: format, engine: self)
            input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 50), format: format) { buffer, _ in
                capture.take(buffer)
            }
            self.capture = capture
        }
        audio = engine
        engine.prepare()
        try engine.start()
    }

    private func audioStop() {
        #if DEBUG
        toneTimer?.cancel()
        toneTimer = nil
        #endif
        guard let engine = audio else { return }
        audio = nil
        if capture != nil {
            engine.inputNode.removeTap(onBus: 0)
            capture = nil
            relay.audioCut()
        }
        engine.stop()
    }

    #if DEBUG
    /// Sends a tone in real time, a frame each 1024 samples, as the microphone would.
    private func toneStart() throws {
        let encoder = try HappyCallAACEncoder()
        HappyCallMediaLog.note("tone, \(encoder.hardware ? "hardware" : "software") AAC")
        let started = ProcessInfo.processInfo.systemUptime
        var sent = 0
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "happy.calls.tone", qos: .userInteractive))
        timer.schedule(deadline: .now(), repeating: .milliseconds(10))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let due = Int((ProcessInfo.processInfo.systemUptime - started) * HappyCallCodec.sampleRate)
            while sent + HappyCallCodec.aacFrameSamples <= due {
                let block = (0..<HappyCallCodec.aacFrameSamples).map { index in
                    Float(sin(2 * Double.pi * 440 * Double(sent + index) / HappyCallCodec.sampleRate) * 0.3)
                }
                sent += HappyCallCodec.aacFrameSamples
                self.send(block, encoder: encoder)
            }
        }
        timer.resume()
        toneTimer = timer
    }
    #endif

    // MARK: Sending

    /// One 1024-sample block from the microphone, at 48 kHz: encoded, sealed and sent.
    fileprivate func send(_ samples: [Float], encoder: HappyCallAACEncoder) {
        let muted = mutedFlag.withLock { $0 }
        if !muted {
            let changed = meters.withLock { $0.me.take(samples, at: ProcessInfo.processInfo.systemUptime) }
            if changed { events.selfSpeaking(meters.withLock { $0.me.speaking }) }
        }
        // Muted sends silence, as the desktop's disabled track: the timeline and the recording go on.
        let pcm = muted ? [Int16](repeating: 0, count: samples.count)
            : samples.map { Int16(max(-1, min(1, $0)) * Float(Int16.max)) }
        guard let unit = encoder.encode(pcm) else { return }
        let timestamp = samplesSent.withLock { sent in
            defer { sent += UInt64(HappyCallCodec.aacFrameSamples) }
            return sent * 1_000_000 / UInt64(HappyCallCodec.sampleRate)
        }
        let counter = CallFrameCounters.next(participantId: session.participantId, track: Self.audioTrack)
        guard let sealed = try? CallFrameCrypto.seal(unit, key: senderKey, counter: counter, timestampMicros: timestamp) else { return }
        do {
            try relay.audioWrite(timestampUs: timestamp, payload: sealed, keyframe: false)
            counts.withLock { $0.framesSent += 1 }
        } catch {
            // Closed or between connections: the frame is gone, the call goes on.
        }
    }

    // MARK: Receiving

    fileprivate func statusUpdated(_ status: RelayStatus) {
        switch status {
        case .connecting: events.connection(.connecting)
        case .connected: events.connection(.connected)
        case .reconnecting: events.connection(.reconnecting)
        case .refused(let reason): events.relayRefused(reason)
        }
    }

    fileprivate func peerTrack(_ participantId: String, _ track: PeerTrack?) {
        queue.async { [self] in
            guard !closed else { return }
            mixer.reset(participantId)
            guard let track else {
                peers[participantId] = nil
                _ = meters.withLock { $0.peers.removeValue(forKey: participantId) }
                events.peer(participantId, nil)
                return
            }
            var peer = peers[participantId] ?? Peer()
            // Only frames sealed with the call's key are played.
            if track.encryption == CallFrameCrypto.scheme,
               let decoder = HappyCallDecoder(codec: track.codec, sampleRate: Double(track.sampleRate), channels: track.channels, description: track.description) {
                peer.opener = CallFrameOpener(callKey: session.key, participantId: participantId, track: track.track)
                peer.decoder = decoder
            } else {
                HappyCallMediaLog.note("peer track refused: \(track.codec) \(track.encryption ?? "unsealed")")
                peer.opener = nil
                peer.decoder = nil
            }
            peers[participantId] = peer
            report(participantId)
        }
    }

    fileprivate func peerFrame(_ participantId: String, _ timestamp: UInt64, _ payload: Data) {
        queue.async { [self] in
            guard !closed else { return }
            guard var peer = peers[participantId], peer.opener != nil, let decoder = peer.decoder else {
                counts.withLock { $0.framesDropped += 1 }
                return
            }
            let outcome = peer.opener!.open(payload, timestampMicros: timestamp)
            guard case .opened(let unit) = outcome else {
                peers[participantId] = peer
                counts.withLock { $0.framesDropped += 1 }
                return
            }
            guard let pcm = decoder.decode(unit) else {
                peers[participantId] = peer
                counts.withLock { $0.framesDropped += 1 }
                return
            }
            counts.withLock { $0.framesReceived += 1 }
            let samples = pcm.map { Float($0) / Float(Int16.max) }
            let now = ProcessInfo.processInfo.systemUptime
            peer.lastFrame = now
            peers[participantId] = peer
            mixer.push(participantId, samples)
            #if DEBUG
            Self.heard?(participantId, samples)
            #endif
            meters.withLock { meters in
                var meter = meters.peers[participantId] ?? HappyCallMeter()
                _ = meter.take(samples, at: now)
                meters.peers[participantId] = meter
            }
            report(participantId)
        }
    }

    private func heardCheck() {
        guard !closed else { return }
        let now = ProcessInfo.processInfo.systemUptime
        for (participantId, peer) in peers where peer.reported?.heard == true && now - peer.lastFrame > Self.heardHold {
            _ = meters.withLock { $0.peers[participantId]?.silence() }
            report(participantId)
        }
        for participantId in peers.keys where peers[participantId]?.reported?.speaking == true {
            _ = meters.withLock { $0.peers[participantId]?.take([], at: now) }
            report(participantId)
        }
    }

    /// Tells the store how a peer sounds, when that changed.
    private func report(_ participantId: String) {
        guard var peer = peers[participantId] else { return }
        let now = ProcessInfo.processInfo.systemUptime
        let speaking = meters.withLock { $0.peers[participantId]?.speaking ?? false }
        let media = HappyCallsStore.PeerMedia(heard: peer.lastFrame > 0 && now - peer.lastFrame <= Self.heardHold, speaking: speaking)
        guard media != peer.reported else { return }
        peer.reported = media
        peers[participantId] = peer
        events.peer(participantId, media)
    }

    /// The core's listener: every callback comes from its runtime's threads.
    final class Listener: CallRelayListener, @unchecked Sendable {
        weak var engine: HappyCallMediaEngine?

        func statusUpdated(status: RelayStatus) { engine?.statusUpdated(status) }
        func peerTrack(participantId: String, track: PeerTrack?) { engine?.peerTrack(participantId, track) }
        func peerFrame(participantId: String, track: String, timestampUs: UInt64, payload: Data) {
            engine?.peerFrame(participantId, timestampUs, payload)
        }
    }

    /// The microphone's samples, converted to 48 kHz mono and cut into the
    /// encoder's 1024-sample frames. On the input tap's thread.
    final class Capture: @unchecked Sendable {
        private let converter: AVAudioConverter
        private let target: AVAudioFormat
        private let encoder: HappyCallAACEncoder
        private weak var engine: HappyCallMediaEngine?
        private var pending: [Float] = []

        init(from format: AVAudioFormat, engine: HappyCallMediaEngine) throws {
            target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: HappyCallCodec.sampleRate, channels: 1, interleaved: false)!
            guard let converter = AVAudioConverter(from: format, to: target) else {
                throw HappyCallCodec.Failure(what: "No microphone converter", status: -1)
            }
            self.converter = converter
            encoder = try HappyCallAACEncoder()
            self.engine = engine
            HappyCallMediaLog.note("capture \(format.sampleRate) Hz \(format.channelCount) ch, \(encoder.hardware ? "hardware" : "software") AAC")
        }

        func take(_ buffer: AVAudioPCMBuffer) {
            guard let engine else { return }
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 64
            guard let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var given = false
            var error: NSError?
            converter.convert(to: converted, error: &error) { _, status in
                if given {
                    status.pointee = .noDataNow
                    return nil
                }
                given = true
                status.pointee = .haveData
                return buffer
            }
            guard error == nil, let channel = converted.floatChannelData?[0] else { return }
            pending.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(converted.frameLength)))
            let size = HappyCallCodec.aacFrameSamples
            while pending.count >= size {
                engine.send(Array(pending[0..<size]), encoder: encoder)
                pending.removeFirst(size)
            }
        }
    }
}

/// A voice's level, eased, and whether it is speaking, with a short hold.
/// The desktop's `SpeakingMeter`.
struct HappyCallMeter {
    var level: Float = 0
    var speaking = false
    private var heardAt: TimeInterval = 0

    /// Takes a block of samples; true when `speaking` changed.
    mutating func take(_ samples: [Float], at now: TimeInterval) -> Bool {
        var sum: Float = 0
        for sample in samples { sum += sample * sample }
        let measured = min(1, (sum / Float(max(1, samples.count))).squareRoot() * 4)
        level = max(measured, level * 0.85)
        if measured >= HappyCallMediaEngine.speakingLevel { heardAt = now }
        let speaking = heardAt != 0 && now - heardAt < HappyCallMediaEngine.speakingHold
        guard speaking != self.speaking else { return false }
        self.speaking = speaking
        return true
    }

    mutating func silence() -> Bool {
        level = 0
        heardAt = 0
        guard speaking else { return false }
        speaking = false
        return true
    }
}

/// Every peer's decoded voice, queued and summed for the source node. A
/// voice starts once it has a little buffered and is cut back when it falls
/// more than a quarter second behind, as the desktop's playout.
final class HappyCallMixer: @unchecked Sendable {
    /// Buffered before a voice starts playing, absorbing jitter: 60 ms.
    static let start = 2_880
    /// The most buffered before late audio is skipped: 250 ms.
    static let most = 12_000

    private struct Voice {
        var samples: [Float] = []
        var read = 0
        var playing = false
        var buffered: Int { samples.count - read }
    }

    private let voices = OSAllocatedUnfairLock(initialState: [String: Voice]())

    func push(_ participantId: String, _ samples: [Float]) {
        voices.withLock { voices in
            var voice = voices[participantId] ?? Voice()
            if voice.read > 0, voice.read >= voice.samples.count / 2 {
                voice.samples.removeFirst(voice.read)
                voice.read = 0
            }
            voice.samples.append(contentsOf: samples)
            if voice.buffered > Self.most { voice.read = voice.samples.count - Self.start }
            if voice.buffered >= Self.start { voice.playing = true }
            voices[participantId] = voice
        }
    }

    func reset(_ participantId: String) {
        _ = voices.withLock { $0.removeValue(forKey: participantId) }
    }

    func removeAll() {
        voices.withLock { $0 = [:] }
    }

    /// Sums every playing voice into `frames` samples. On the render thread.
    func render(into output: UnsafeMutablePointer<Float>, frames: Int) {
        output.initialize(repeating: 0, count: frames)
        voices.withLockUnchecked { voices in
            for key in voices.keys {
                guard var voice = voices[key], voice.playing else { continue }
                let take = min(frames, voice.buffered)
                voice.samples.withUnsafeBufferPointer { samples in
                    for index in 0..<take { output[index] += samples[voice.read + index] }
                }
                voice.read += take
                // Run dry: wait to buffer again rather than stutter.
                if voice.buffered == 0 { voice.playing = false }
                voices[key] = voice
            }
        }
        for index in 0..<frames { output[index] = max(-1, min(1, output[index])) }
    }
}

#endif
