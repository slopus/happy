#if canImport(UIKit) && canImport(HappyCallsCore) && DEBUG
import AVFoundation
import Foundation
import HappyCallsCore
import HappyCore
import HappyCrypto

/// A call's media against a relay without a server, for interop checks on
/// the simulator: launched with `HAPPY_CALLS_TRIAL_RELAY` (the relay's URL,
/// dialed as a session's), it joins call `HAPPY_CALLS_TRIAL_CALL` (`ios1`) as
/// `HAPPY_CALLS_TRIAL_ME` (`ios`) with the recorder tests' key (32 bytes of
/// 0x07), plays `HAPPY_CALLS_TRIAL_PEERS` (`p1`, comma separated), sends a
/// 440 Hz tone with `HAPPY_CALLS_TONE=1`, and leaves after
/// `HAPPY_CALLS_TRIAL_SECONDS` (30). Writes `calls-trial.log` and each
/// peer's decoded voice, `heard-<participant>.wav`, to Documents.
public enum HappyCallsTrial {
    public static func startIfAsked() {
        let environment = ProcessInfo.processInfo.environment
        guard let url = environment["HAPPY_CALLS_TRIAL_RELAY"] else { return }
        let call = environment["HAPPY_CALLS_TRIAL_CALL"] ?? "ios1"
        let me = environment["HAPPY_CALLS_TRIAL_ME"] ?? "ios"
        let peers = (environment["HAPPY_CALLS_TRIAL_PEERS"] ?? "p1").split(separator: ",").map(String.init)
        let seconds = Double(environment["HAPPY_CALLS_TRIAL_SECONDS"] ?? "") ?? 30
        HappyCallMediaEngine.tone = environment["HAPPY_CALLS_TONE"] == "1"
        let namespace = "calls/" + call
        let session = HappyCallWire.Session(
            relay: HappyCallWire.Relay(url: url, token: nil, protocols: ["moq-transport-18"], expiresAt: Date().timeIntervalSince1970 * 1000 + 3_600_000),
            namespace: namespace, publish: namespace + "/" + me, participantId: me, preferredCodec: "mp4a.40.2", fallbackCodec: "opus",
            key: Data(repeating: 7, count: 32))
        let log = Log()
        let heard = Heard()
        HappyCallMediaEngine.heard = { participantId, samples in heard.take(participantId, samples) }
        let events = HappyCallMediaEvents(
            connection: { log.write("connection \($0)") },
            relayRefused: { log.write("refused \($0)") },
            microphone: { log.write("microphone \($0)") },
            peer: { log.write("peer \($0) \($1.map { "heard \($0.heard) speaking \($0.speaking)" } ?? "gone")") },
            selfSpeaking: { log.write("self speaking \($0)") })
        Task.detached {
            log.write("trial \(call) as \(me), peers \(peers), tone \(HappyCallMediaEngine.tone), core \(coreVersion())")
            do {
                let media = try await HappyCallMediaEngine.open(session, events)
                media.participantsUpdate(Dictionary(uniqueKeysWithValues: peers.map { ($0, namespace + "/" + $0) }))
                let began = Date()
                while Date().timeIntervalSince(began) < seconds {
                    try? await Task.sleep(for: .seconds(1))
                    let stats = media.stats()
                    log.write("stats sent \(stats.framesSent) received \(stats.framesReceived) dropped \(stats.framesDropped) heard \(heard.counts()) level \(media.level(nil))")
                }
                media.close()
                heard.write()
                log.write("done")
            } catch {
                log.write("failed \(error)")
            }
        }
    }

    private static var documents: URL {
        (try? FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
    }

    private final class Log: @unchecked Sendable {
        private let lock = NSLock()
        private let file = HappyCallsTrial.documents.appendingPathComponent("calls-trial.log")

        init() { try? Data().write(to: file) }

        func write(_ line: String) {
            lock.withLock {
                HappyCallMediaLog.note("trial: " + line)
                guard let handle = try? FileHandle(forWritingTo: file) else { return }
                handle.seekToEndOfFile()
                handle.write(Data((line + "\n").utf8))
                try? handle.close()
            }
        }
    }

    private final class Heard: @unchecked Sendable {
        private let lock = NSLock()
        private var voices: [String: [Float]] = [:]

        func take(_ participantId: String, _ samples: [Float]) {
            lock.withLock { voices[participantId, default: []].append(contentsOf: samples) }
        }

        func counts() -> [String: Int] {
            lock.withLock { voices.mapValues(\.count) }
        }

        func write() {
            let voices = lock.withLock { self.voices }
            let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: HappyCallCodec.sampleRate, channels: 1, interleaved: false)!
            for (participantId, samples) in voices where !samples.isEmpty {
                let url = HappyCallsTrial.documents.appendingPathComponent("heard-\(participantId).wav")
                guard let file = try? AVAudioFile(forWriting: url, settings: format.settings),
                      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)) else { continue }
                buffer.frameLength = AVAudioFrameCount(samples.count)
                samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
                try? file.write(from: buffer)
            }
        }
    }
}
#endif
