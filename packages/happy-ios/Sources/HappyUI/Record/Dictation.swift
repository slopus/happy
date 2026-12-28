#if canImport(UIKit)
import AVFAudio
import HappyCore
import HappyLayout
import Speech
import UIKit

/// The phone's own dictation: the microphone into Speech, on the device
/// only, so nothing said leaves the phone until it is sent as text. It
/// listens from the press; the words are recognized as they are spoken
/// (`DictationRecognition`), and `finish` waits for the last of them.
///
/// Or, when Settings › Agents › Dictation has a transcription service
/// chosen (`DictationSettings.active`), the recording goes to a temporary
/// file and, once stopped, to that service (`TranscriptionClient`): no
/// words while speaking, the whole text after. The file is deleted once
/// the words are in, the recording is thrown away, or a failure is
/// dismissed; nothing is kept. A failed upload is never retried
/// elsewhere on its own: `retryOnDevice` runs only when the person asks.
@MainActor
final class Dictation {
    enum Access: Equatable {
        case granted
        /// The microphone or speech recognition hasn't been asked yet.
        case needsAsking
        case microphoneDenied
        case speechDenied
        /// No recognizer for the language that runs on this phone.
        case unavailable
    }

    enum Failure: Error {
        case unavailable
        case audio
    }

    /// What a finished recording came to.
    enum Outcome: Equatable {
        /// The words; empty when nothing was heard.
        case text(String)
        /// The service gave no words. The recording is kept for
        /// `retryOnDevice` until `discardPending`.
        case failed(TranscriptionFailure)
        /// Asked to try on the phone, which can't recognize this language.
        case deviceUnavailable
        /// The recording couldn't be written whole: nothing is uploaded.
        case recordingFailed
        /// Asked to try on the phone, but Speech Recognition isn't allowed.
        case speechDenied
    }

    /// The voice's loudness, 0 to 1, a few times a second.
    var onLevel: ((CGFloat) -> Void)?
    /// The words so far as they are recognized: what is settled, and the
    /// reading after it that may still change. Each call replaces the last;
    /// `("", "")` when a recording starts or is cancelled.
    var onTranscript: ((_ finalized: String, _ volatile: String) -> Void)?

    /// Input ended unexpectedly. Finish any on-device words as a draft,
    /// even if the person lifted their finger just before the notification.
    var onAudioFailure: (() -> Void)?
    private(set) var interrupted = false

    private var microphone: DictationMicrophone?
    private var recognition: DictationRecognition?
    /// The words so far.
    private var transcript = DictationTranscript()
    private var feeding: Task<Void, Never>?
    private var scripted: Task<Void, Never>?
    private(set) var isRunning = false

    /// The service this recording goes to; nil on the phone.
    private var service: TranscriptionService?
    /// The recording on its way to a file, while it records for a service.
    private var writer: DictationFileWriter?
    /// The recorded file, from the stop until its words are in or it is
    /// thrown away.
    private(set) var pendingAudio: URL?
    private var startedAt: Date?
    private var upload: Task<Outcome, Never>?
    /// Never follows a redirect: the audio goes only where it was set to go.
    private static let transport = NoRedirectURLSessionTransport(requestTimeout: 300)
    /// Where recordings for a service go out; a test puts its own here.
    var transport: any HTTPTransport = Dictation.transport
    /// A test's sound in place of the microphone, which is then neither
    /// asked for nor opened.
    var audioSource: ((_ sink: @escaping @Sendable (AVAudioPCMBuffer) -> Void) throws -> Void)?

    /// Whether this recording goes to a service.
    var usesService: Bool { service != nil }

    /// `access(service:)`, for this one's own source of sound.
    func access(service: Bool) -> Access {
        service && audioSource != nil ? .granted : Self.access(service: service)
    }

    /// What may be used now, without asking. A service needs only the
    /// microphone: speech recognition stays off the phone.
    static func access(service: Bool = false) -> Access {
        if fileSource != nil {
            return service ? .granted : speechAccess() ?? .needsAsking
        }
        switch AVAudioApplication.shared.recordPermission {
        case .undetermined: return .needsAsking
        case .denied: return .microphoneDenied
        default: break
        }
        return service ? .granted : speechAccess() ?? .needsAsking
    }

    private static func speechAccess() -> Access? {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .notDetermined: return nil
        case .denied, .restricted: return .speechDenied
        default: return recognizer() == nil ? .unavailable : .granted
        }
    }

    /// Asks for what hasn't been asked: the microphone, then speech.
    /// Allowed, the models for two languages start downloading at once,
    /// not when a microphone next appears, so the next recordings can
    /// already choose (`prefetch`).
    static func ask(multilingual: Bool, service: Bool = false) async -> Access {
        if fileSource == nil, AVAudioApplication.shared.recordPermission == .undetermined {
            _ = await AVAudioApplication.requestRecordPermission()
        }
        if service { return access(service: true) }
        if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
            _ = await askSpeech()
        }
        let access = access()
        if access == .granted { prefetch(multilingual: multilingual) }
        return access
    }

    /// Speech answers on a queue of its own: the callback is made outside
    /// the main actor, or Swift traps when it runs there.
    nonisolated private static func askSpeech() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { done in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
        }
    }

    /// The recognizer for the language the person most likely speaks
    /// (`DictationLanguages`); nil when none runs on the device.
    private static func recognizer() -> SFSpeechRecognizer? {
        DictationLanguages.recognizer(allowUnavailableOnDevice: simulatorScript != nil)
    }

    /// Settings › Agents › Multilingual dictation, as the next recording
    /// should use it.
    var multilingual = true

    /// The languages a recording listens in, best ranked first: two, for
    /// the recording's words to decide between (`DictationRecognition`),
    /// only when `multilingual` and the person has two.
    private static func candidates(multilingual: Bool) -> [Locale] {
        DictationLanguages.listeningLocales(supported: Array(SFSpeechRecognizer.supportedLocales()), multilingual: multilingual)
    }

    private static var prefetched: [Locale] = []

    /// Downloads, in the background, the models for listening in two
    /// languages, so the first recording can already choose. Only with
    /// `multilingual` on, speech recognition allowed and a second language
    /// of the person's; nothing otherwise. Nothing is heard.
    static func prefetch(multilingual: Bool) {
        guard multilingual, SFSpeechRecognizer.authorizationStatus() == .authorized else { return }
        let locales = candidates(multilingual: true)
        guard locales.count > 1, locales != prefetched else { return }
        prefetched = locales
        DictationRecognition.prefetch(locales)
    }

    /// Starts listening at once: on the phone, or into a file for
    /// `service` when one is given.
    func start(service: TranscriptionService? = nil) throws {
        guard !isRunning, recognition == nil else { throw Failure.audio }
        discardPending()
        interrupted = false
        self.service = nil
        if let service { return try startRecording(for: service) }
        guard let recognizer = Self.recognizer() else { throw Failure.unavailable }
        publish(DictationTranscript())
        let candidates = Self.candidates(multilingual: multilingual)
        DictationLog.note("start multilingual \(multilingual) signals \(DictationLanguages.signals()) ranked \(DictationLanguages.rankedLocales(supported: Array(SFSpeechRecognizer.supportedLocales())).map(\.identifier)) listening \(candidates.map(\.identifier)) recognizer \(recognizer.locale.identifier) onDevice \(recognizer.supportsOnDeviceRecognition)")
        let recognition = DictationRecognition(recognizer: recognizer, candidates: candidates)
        let audio = recognition.audio
        try startAudio(into: audio.append)
        if let script = Self.simulatorScript {
            // The simulator can't load Speech's model: the script's words
            // come in as they would, settling at each sentence's end.
            audio.close()
            scripted = Task { [weak self] in await self?.play(script) }
        } else {
            self.recognition = recognition
            // Only while it is this recording's: a reading that comes late
            // never writes into the next one.
            recognition.onTranscript = { [weak self, weak recognition] transcript in
                guard let self, let recognition, self.recognition === recognition else { return }
                publish(transcript)
            }
            recognition.start()
        }
        isRunning = true
    }

    /// The microphone into a file, for a service: the same audio session
    /// and level as on the phone, no recognizer.
    /// It publishes no transcript: the host's text stays as it is until
    /// the words are back.
    private func startRecording(for service: TranscriptionService) throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(Self.filePrefix)\(UUID().uuidString).m4a")
        let writer = DictationFileWriter(url: url)
        do {
            try startAudio(into: writer.append)
        } catch {
            writer.close()
            try? FileManager.default.removeItem(at: url)
            throw error
        }
        DictationLog.note("start service")
        self.service = service
        self.writer = writer
        pendingAudio = url
        startedAt = Date()
        isRunning = true
    }

    /// Stops listening and waits, a moment at most, for the last words; for
    /// a service, until it has answered, given up or been cancelled.
    func finish() async -> Outcome {
        if service != nil { return await finishRecording() }
        return .text(await finishListening())
    }

    private func finishRecording() async -> Outcome {
        guard isRunning else { return .failed(.cancelled) }
        isRunning = false
        stopAudio()
        let wroteWhole = writer?.close() ?? false
        writer = nil
        guard let service, let url = pendingAudio else { return .failed(.cancelled) }
        guard wroteWhole, !interrupted else {
            discardPending()
            return .recordingFailed
        }
        recordedSeconds = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        // A stop before the first sound: no file was ever made.
        guard FileManager.default.fileExists(atPath: url.path) else {
            discardPending()
            return .text("")
        }
        return await send(url, to: service)
    }

    /// How long the last recording for a service ran: its upload's timeout.
    private var recordedSeconds: TimeInterval = 0

    /// The kept recording, sent to the same service once more, because the
    /// person asked after it failed (the VPN back on, say).
    func retryService() async -> Outcome {
        guard let service, let url = pendingAudio, FileManager.default.fileExists(atPath: url.path) else { return .failed(.cancelled) }
        return await send(url, to: service)
    }

    /// The recording at `url` to `service`; kept afterwards only while a
    /// retry may still be asked for.
    private func send(_ url: URL, to service: TranscriptionService) async -> Outcome {
        let seconds = recordedSeconds
        let language = multilingual ? nil : Self.candidates(multilingual: false).first?.language.languageCode?.identifier
        let audio: Data
        do {
            audio = try Data(contentsOf: url)
        } catch {
            discardPending()
            return .recordingFailed
        }
        // A press too short to hold any sound: nothing was said.
        guard !audio.isEmpty else {
            discardPending()
            return .text("")
        }
        // Long recordings take the service a while: a minute, and a second
        // more for each second said past half a minute.
        let timeout = Duration.seconds(60 + max(0, Int(seconds) - 30))
        let client = TranscriptionClient(transport: transport, timeout: timeout)
        let started = Date()
        let upload = Task.detached { () -> Outcome in
            do throws(TranscriptionFailure) {
                return .text(try await client.transcribe(audio, fileName: "dictation.m4a", mimeType: "audio/mp4", language: language, service: service))
            } catch {
                return .failed(error)
            }
        }
        self.upload = upload
        let outcome = await upload.value
        if self.upload == upload { self.upload = nil }
        DictationLog.note("service \(Self.describe(outcome)) after \(Int(Date().timeIntervalSince(started) * 1000)) ms, \(audio.count) bytes")
        // Kept only while a retry (on the phone, or the service again) may
        // still be asked for, and only if a cancel hasn't already taken it.
        switch outcome {
        case .failed(.cancelled), .text: if pendingAudio == url { discardPending() }
        case .failed, .deviceUnavailable, .recordingFailed, .speechDenied: break
        }
        return outcome
    }

    /// Stops the upload under way; its `finish` returns `.failed(.cancelled)`.
    func cancelTranscription() {
        upload?.cancel()
    }

    /// The on-device retry under way, if any: a cancel ends it.
    private var retrying: RetryRecognition?

    /// The kept recording, recognized on the phone this time, because the
    /// person asked after the service failed. On the device only.
    func retryOnDevice() async -> Outcome {
        guard let url = pendingAudio else { return .failed(.cancelled) }
        if SFSpeechRecognizer.authorizationStatus() == .notDetermined { _ = await Self.askSpeech() }
        // Cancelled while asked (the file is gone): nothing to recognize.
        guard pendingAudio == url else { return .failed(.cancelled) }
        guard SFSpeechRecognizer.authorizationStatus() == .authorized else { return .speechDenied }
        guard let recognizer = Self.recognizer(), recognizer.supportsOnDeviceRecognition else { return .deviceUnavailable }
        let retry = RetryRecognition()
        retrying = retry
        defer { if retrying === retry { retrying = nil } }
        let text = await Self.recognize(url, locale: recognizer.locale, retry: retry)
        DictationLog.note("retry on device \(text == nil ? "failed" : "done")")
        // Only this recording's file: a newer one may be pending by now.
        if pendingAudio == url { discardPending() }
        guard let text else { return .deviceUnavailable }
        if !text.isEmpty { DictationLanguages.rememberSuccess(locale: recognizer.locale) }
        return .text(text)
    }

    /// The kept recording goes: nothing of it stays on the phone.
    func discardPending() {
        guard let url = pendingAudio else { return }
        pendingAudio = nil
        try? FileManager.default.removeItem(at: url)
    }

    static let filePrefix = "happy-dictation-"

    /// Recordings a crash or a kill left in the temporary folder go at the
    /// first microphone after launch.
    static func sweepLeftovers() {
        let folder = FileManager.default.temporaryDirectory
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return }
        for name in names where name.hasPrefix(filePrefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    static func describe(_ outcome: Outcome) -> String {
        switch outcome {
        case .text(let text): text.isEmpty ? "nothing heard" : "done"
        case .failed(let failure): "failed \(failure)"
        case .deviceUnavailable: "device unavailable"
        case .recordingFailed: "recording failed"
        case .speechDenied: "speech denied"
        }
    }

    /// A whole file through Speech, on the device only: its final words,
    /// or nil when it couldn't, was cancelled (`retry.cancel()`) or took
    /// longer than two minutes.
    nonisolated private static func recognize(_ url: URL, locale: Locale, retry: RetryRecognition) async -> String? {
        guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition else { return nil }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        let once = ResumeOnce()
        return await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            nonisolated(unsafe) let task = recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal {
                    once.run { done.resume(returning: result.bestTranscription.formattedString) }
                } else if error != nil {
                    once.run { done.resume(returning: nil) }
                }
            }
            let stop: @Sendable () -> Void = {
                task.cancel()
                once.run { done.resume(returning: nil) }
            }
            retry.onCancel(stop)
            DispatchQueue.global().asyncAfter(deadline: .now() + 120, execute: stop)
        }
    }

    /// Stops listening and waits, a moment at most, for the last words.
    private func finishListening() async -> String {
        guard isRunning else { return transcript.text }
        isRunning = false
        stopAudio()
        if let recognition {
            _ = await recognition.finish()
            DictationLog.note("finished \(recognition.engine?.rawValue ?? "none") \(recognition.locale.identifier) [\(transcript.text)]")
            self.recognition = nil
            if !transcript.text.isEmpty { DictationLanguages.rememberSuccess(locale: recognition.locale) }
        } else if let script = Self.simulatorScript, let words = try? String(contentsOf: script, encoding: .utf8) {
            var transcript = DictationTranscript()
            transcript.finalize(words)
            publish(transcript)
        }
        return transcript.text
    }

    /// Stops listening and forgets what was heard: a recording for a
    /// service is deleted, and an upload under way stops.
    func cancel() {
        retrying?.cancel()
        retrying = nil
        upload?.cancel()
        upload = nil
        if isRunning {
            isRunning = false
            stopAudio()
            writer?.close()
            writer = nil
            recognition?.cancel()
            recognition = nil
            // A service's recording showed nothing: nothing to take back.
            if service == nil { publish(DictationTranscript()) }
        }
        discardPending()
    }

    private func publish(_ transcript: DictationTranscript) {
        self.transcript = transcript
        onTranscript?(transcript.finalized, transcript.volatile)
    }

    /// The simulator's words, one every quarter second, settled at each
    /// `.`, `,`, `!` or `?`.
    private func play(_ script: URL) async {
        guard let words = try? String(contentsOf: script, encoding: .utf8) else { return }
        var transcript = DictationTranscript()
        var sentence: [Substring] = []
        for word in words.split(whereSeparator: \.isWhitespace) {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, isRunning else { return }
            sentence.append(word)
            if let last = word.last, ".,!?".contains(last) {
                transcript.finalize(sentence.joined(separator: " "))
                sentence = []
            } else {
                transcript.revise(sentence.joined(separator: " "))
            }
            publish(transcript)
        }
    }

    private func startAudio(into sink: @escaping @Sendable (AVAudioPCMBuffer) -> Void) throws {
        if let audioSource { return try audioSource(sink) }
        let level: @Sendable (CGFloat) -> Void = { [weak self] value in
            Task { @MainActor in self?.onLevel?(value) }
        }
        if let file = Self.fileSource {
            feeding = Self.feed(file, into: sink, level: level)
            return
        }
        let microphone = DictationMicrophone(
            makeTap: { Self.tap(sink, level: level) },
            failed: { [weak self] in
                guard let self else { return }
                interrupted = true
                stopAudio()
                onAudioFailure?()
            })
        do {
            try microphone.start()
            self.microphone = microphone
        } catch {
            throw Failure.audio
        }
    }

    private func stopAudio() {
        scripted?.cancel()
        scripted = nil
        feeding?.cancel()
        feeding = nil
        microphone?.stop()
        microphone = nil
    }

    /// The microphone's tap, made outside the main actor: it runs on the
    /// audio thread.
    nonisolated private static func tap(_ sink: @escaping @Sendable (AVAudioPCMBuffer) -> Void, level: @escaping @Sendable (CGFloat) -> Void) -> AVAudioNodeTapBlock {
        var last = 0.0
        return { buffer, when in
            #if DEBUG
            if last == 0 {
                let rate = buffer.format.sampleRate
                let channels = buffer.format.channelCount
                Task { DictationLog.note("audio first buffer rate=\(rate) channels=\(channels)") }
            }
            #endif
            sink(buffer)
            let now = AVAudioTime.seconds(forHostTime: when.hostTime)
            // A level 20 times a second is plenty for the ring's lag.
            guard now - last > 0.05 || last == 0 else { return }
            last = now
            level(RecordMotion.level(rms: rms(buffer)))
        }
    }

    nonisolated private static func rms(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for index in 0..<Int(buffer.frameLength) {
            sum += samples[index] * samples[index]
        }
        return (sum / Float(buffer.frameLength)).squareRoot()
    }

    // MARK: A recording in place of the microphone (DEBUG)

    #if DEBUG
    private static var trial: Dictation?

    /// `HAPPY_DICTATION_TRIAL=<seconds>`: at launch, one recording of
    /// `HAPPY_DICTATION_AUDIO` that long, with no one pressing anything;
    /// what it chose and heard goes to Documents/dictation.log.
    static func trialIfAsked() {
        guard let seconds = ProcessInfo.processInfo.environment["HAPPY_DICTATION_TRIAL"].flatMap(Double.init) else { return }
        let multilingual = ProcessInfo.processInfo.environment["HAPPY_DICTATION_MULTILINGUAL"] != "0"
        Task { @MainActor in
            let access = await ask(multilingual: multilingual)
            DictationLog.note("trial access \(access) speech \(SFSpeechRecognizer.authorizationStatus().rawValue)")
            let dictation = Dictation()
            dictation.multilingual = multilingual
            trial = dictation
            do { try dictation.start() } catch { return DictationLog.note("trial start failed \(error)") }
            try? await Task.sleep(for: .seconds(seconds))
            let outcome = await dictation.finish()
            DictationLog.note("trial done \(describe(outcome))")
            trial = nil
        }
    }
    #endif

    /// `HAPPY_DICTATION_AUDIO`: a sound file, in Documents or a full path,
    /// played into the recognizer at its own pace in place of the
    /// microphone, so a device run hears the same words every time.
    static var fileSource: URL? {
        #if DEBUG
        guard let name = ProcessInfo.processInfo.environment["HAPPY_DICTATION_AUDIO"], !name.isEmpty else { return nil }
        if name.hasPrefix("/") { return URL(fileURLWithPath: name) }
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(name)
        #else
        return nil
        #endif
    }

    /// A simulator run playing a file takes the file's words from a text
    /// file beside it (`dictation.wav.txt`) when there is one. Without one
    /// it tries Speech itself, which so far hears nothing: the iOS 27.0
    /// simulator installs the models, but SpeechAnalyzer has no audio
    /// format for them (`noFormat`), and iOS 26.5's has no on-device
    /// recognizer at all.
    private static var simulatorScript: URL? {
        #if targetEnvironment(simulator)
        guard let script = fileSource?.appendingPathExtension("txt"), FileManager.default.fileExists(atPath: script.path) else { return nil }
        return script
        #else
        return nil
        #endif
    }

    nonisolated private static func feed(_ url: URL, into sink: @escaping @Sendable (AVAudioPCMBuffer) -> Void, level: @escaping @Sendable (CGFloat) -> Void) -> Task<Void, Never> {
        Task.detached {
            guard let file = try? AVAudioFile(forReading: url) else { return }
            // When it played, beside the file, so a film of the run can be
            // given the sound it heard.
            mark("start", for: url)
            defer { mark("stop", for: url) }
            let chunk = AVAudioFrameCount(file.processingFormat.sampleRate / 20)
            while !Task.isCancelled {
                guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: chunk),
                      (try? file.read(into: buffer, frameCount: chunk)) != nil, buffer.frameLength > 0 else { break }
                sink(buffer)
                level(RecordMotion.level(rms: rms(buffer)))
                try? await Task.sleep(for: .milliseconds(50))
            }
            // The file is over: silence, as a quiet room would give.
            while !Task.isCancelled {
                level(0)
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    nonisolated private static func mark(_ event: String, for url: URL) {
        let log = url.appendingPathExtension("times")
        let line = Data("\(event) \(Date().timeIntervalSince1970)\n".utf8)
        if let handle = try? FileHandle(forWritingTo: log) {
            handle.seekToEndOfFile()
            handle.write(line)
            try? handle.close()
        } else {
            try? line.write(to: log)
        }
    }
}
#endif

#if canImport(UIKit)
/// AAC in an MPEG-4 file at the first buffer's rate and channels. Only
/// buffers from a different format after a route change need conversion.
final class DictationFileWriter: @unchecked Sendable {
    let url: URL
    private let lock = NSLock()
    private var file: AVAudioFile?
    private var converter: DictationAudioConverter?
    private var done = false
    /// A write failed or the file couldn't be made: what is there isn't
    /// the whole recording.
    private var failed = false

    init(url: URL) { self.url = url }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.withLock {
            guard !done else { return }
            guard buffer.frameLength > 0 else { return }
            do {
                if file == nil {
                    let format = buffer.format
                    let settings: [String: Any] = [
                        AVFormatIDKey: kAudioFormatMPEG4AAC,
                        AVSampleRateKey: format.sampleRate,
                        AVNumberOfChannelsKey: format.channelCount,
                    ]
                    file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: format.commonFormat, interleaved: format.isInterleaved)
                    converter = DictationAudioConverter(format: format)
                }
                guard let converted = converter?.convert(buffer) else { throw Dictation.Failure.audio }
                try file?.write(from: converted)
            } catch {
                done = true
                failed = true
                #if DEBUG
                let error = error as NSError
                let message = "audio file failed \(error.domain) \(error.code) input=\(buffer.format)"
                Task { DictationLog.note(message) }
                #endif
            }
        }
    }

    /// Ends the file: AVAudioFile writes its last packets and header when
    /// it goes.
    /// Whether the file holds everything heard; a stop before the first
    /// buffer counts as whole (an empty recording).
    @discardableResult
    func close() -> Bool {
        lock.withLock {
            done = true
            file = nil
            return !failed
        }
    }
}

/// Resumes a continuation once, whatever the callback does after.
private final class ResumeOnce: @unchecked Sendable {
    private let lock = NSLock()
    private var ran = false
    func run(_ body: () -> Void) {
        let first = lock.withLock { () -> Bool in
            defer { ran = true }
            return !ran
        }
        if first { body() }
    }
}
#endif

#if canImport(UIKit)
/// A cancel for an on-device retry, from the main actor to Speech's
/// callback: whichever comes first runs the stop, once.
final class RetryRecognition: @unchecked Sendable {
    private let lock = NSLock()
    private var stop: (@Sendable () -> Void)?
    private var cancelled = false

    func onCancel(_ stop: @escaping @Sendable () -> Void) {
        let now = lock.withLock { () -> Bool in
            if cancelled { return true }
            self.stop = stop
            return false
        }
        if now { stop() }
    }

    func cancel() {
        let stop = lock.withLock { () -> (@Sendable () -> Void)? in
            cancelled = true
            defer { self.stop = nil }
            return self.stop
        }
        stop?()
    }
}
#endif

#if canImport(UIKit)
/// The app's way in to `Dictation.sweepLeftovers`, at launch.
@MainActor
public enum DictationCleanup {
    public static func sweep() { Dictation.sweepLeftovers() }
}
#endif

#if canImport(UIKit) && DEBUG
/// The app's way in to `Dictation.trialIfAsked`.
@MainActor
public enum DictationTrial {
    public static func startIfAsked() { Dictation.trialIfAsked() }
}
#endif
