import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// happy-calls-frame-v1: every Happy Calls media frame sealed end to end
/// with the call's key, which the relay never holds. Matches happy-cluster's
/// `hc_calls::media`, the recorder's `frame` and the desktop's
/// `callFrameCrypto.ts`; `crates/hc-calls/vectors/frame-v1.json` is the
/// reference.
///
/// - A sender's key is HKDF-SHA256 of the call key, with an empty salt and
///   info `happy-calls-frame-v1/<participantId>/<track>`, 32 bytes.
/// - The nonce is 4 zero bytes and the frame's counter, 8 bytes big-endian.
/// - The additional data is the frame's timestamp in microseconds, 8 bytes
///   big-endian, which stays in the clear.
/// - A sealed frame is `0x01 || counter || ciphertext || tag`.
public enum CallFrameCrypto {
    public static let scheme = "happy-calls-frame-v1"
    public static let version: UInt8 = 0x01
    public static let callKeyLength = 32
    static let counterLength = 8
    static let tagLength = 16
    static let headerLength = 1 + counterLength

    /// The call key from the session's base64, or nil for anything that is
    /// not 32 bytes of base64.
    public static func callKey(base64: String) -> Data? {
        guard let raw = Data(base64Encoded: base64), raw.count == callKeyLength else { return nil }
        return raw
    }

    /// One sender's track key, derived from the call key.
    public static func senderKey(callKey: Data, participantId: String, track: String) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: callKey),
            salt: Data(),
            info: Data("\(scheme)/\(participantId)/\(track)".utf8),
            outputByteCount: 32
        )
    }

    static func nonce(_ counter: UInt64) -> Data {
        var nonce = Data(count: 4)
        nonce.append(bigEndian: counter)
        return nonce
    }

    static func aad(_ timestampMicros: UInt64) -> Data {
        var aad = Data()
        aad.append(bigEndian: timestampMicros)
        return aad
    }

    /// Seals one frame's codec payload under its counter and timestamp.
    public static func seal(_ payload: Data, key: SymmetricKey, counter: UInt64, timestampMicros: UInt64) throws -> Data {
        do {
            let box = try AES.GCM.seal(payload, using: key, nonce: AES.GCM.Nonce(data: nonce(counter)), authenticating: aad(timestampMicros))
            var frame = Data(capacity: headerLength + payload.count + tagLength)
            frame.append(version)
            frame.append(bigEndian: counter)
            frame.append(box.ciphertext)
            frame.append(box.tag)
            return frame
        } catch {
            throw CryptoError.backend("\(error)")
        }
    }

    /// A frame opened: its counter and codec payload.
    public struct Opened: Equatable, Sendable {
        public var counter: UInt64
        public var payload: Data
    }

    /// Opens one sealed frame, or nil for anything that is not one sealed
    /// with this key at this timestamp. Never throws.
    public static func open(_ frame: Data, key: SymmetricKey, timestampMicros: UInt64) -> Opened? {
        guard frame.count >= headerLength + tagLength, frame[frame.startIndex] == version else { return nil }
        let start = frame.startIndex
        let counter = frame[(start + 1)..<(start + headerLength)].reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        let tagStart = frame.endIndex - tagLength
        do {
            let box = try AES.GCM.SealedBox(
                nonce: AES.GCM.Nonce(data: nonce(counter)),
                ciphertext: frame[(start + headerLength)..<tagStart],
                tag: frame[tagStart...]
            )
            return Opened(counter: counter, payload: try AES.GCM.open(box, using: key, authenticating: aad(timestampMicros)))
        } catch {
            return nil
        }
    }
}

/// One sender's track: its key and the next counter, from 0 and one more
/// each frame. A sender keeps it across reconnects of the same participant,
/// so a counter is never used twice under one key.
public struct CallFrameSealer: Sendable {
    public let key: SymmetricKey
    public private(set) var next: UInt64 = 0

    public init(callKey: Data, participantId: String, track: String) {
        key = CallFrameCrypto.senderKey(callKey: callKey, participantId: participantId, track: track)
    }

    public mutating func seal(_ payload: Data, timestampMicros: UInt64) throws -> Data {
        let counter = next
        next += 1
        return try CallFrameCrypto.seal(payload, key: key, counter: counter, timestampMicros: timestampMicros)
    }
}

/// The app's sender counters, one per participant and track, from 0 and
/// kept for the process: a call's media opened again for the same
/// participant (a renewed join, a reopened microphone) goes on from where the
/// last one stopped, as the desktop's `callFrameCounterNext`.
public enum CallFrameCounters {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var counters: [String: UInt64] = [:]

    /// The counter the next frame on this track is sealed with, taken.
    public static func next(participantId: String, track: String) -> UInt64 {
        let slot = participantId + "/" + track
        return lock.withLock {
            let counter = counters[slot, default: 0]
            counters[slot] = counter + 1
            return counter
        }
    }
}

/// One peer's track, opened: a frame that does not open, or whose counter
/// is not past the highest one opened (a replay), is dropped.
public struct CallFrameOpener: Sendable {
    public let key: SymmetricKey
    public private(set) var highest: UInt64?

    public init(callKey: Data, participantId: String, track: String) {
        key = CallFrameCrypto.senderKey(callKey: callKey, participantId: participantId, track: track)
    }

    public enum Outcome: Equatable, Sendable {
        case opened(Data)
        /// It did not open under this key and timestamp.
        case refused
        /// Its counter was not past the last one opened.
        case replayed
    }

    public mutating func open(_ frame: Data, timestampMicros: UInt64) -> Outcome {
        guard let opened = CallFrameCrypto.open(frame, key: key, timestampMicros: timestampMicros) else { return .refused }
        if let highest, opened.counter <= highest { return .replayed }
        highest = opened.counter
        return .opened(opened.payload)
    }
}

extension Data {
    mutating func append(bigEndian value: UInt64) {
        Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
    }
}
