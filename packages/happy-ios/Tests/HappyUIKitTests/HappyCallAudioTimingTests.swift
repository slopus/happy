#if canImport(UIKit)
import Foundation
import HappyCrypto
@testable import HappyUI
import XCTest

/// Two simulated endpoints in one process. Exercise the real iOS audio
/// converters and encrypted frames with a known signal, without a device,
/// microphone, network or voice provider. No wall-clock performance budget.
final class HappyCallAudioTimingTests: XCTestCase {
    func testAACFrameRoundTrip() throws {
        let key = Data(repeating: 7, count: 32)
        let sender = CallFrameCrypto.senderKey(callKey: key, participantId: "tone", track: "audio")
        var receiver = CallFrameOpener(callKey: key, participantId: "tone", track: "audio")
        let samples = HappyCallCodec.aacFrameSamples
        let rate = HappyCallCodec.sampleRate
        let pcm = (0..<(samples * 120)).map { Int16(12_000 * sin(2 * Double.pi * 440 * Double($0) / rate)) }
        let start = DispatchTime.now().uptimeNanoseconds
        func mark() -> UInt64 { DispatchTime.now().uptimeNanoseconds - start }
        let encoder = try HappyCallAACEncoder()
        let encoderReady = mark()
        let decoder = try XCTUnwrap(HappyCallDecoder(codec: "mp4a.40.2", sampleRate: rate, channels: 1, description: HappyCallCodec.audioSpecificConfig))
        let decoderReady = mark()
        var rows = [[String: UInt64]]()
        var audible = 0
        for index in 0..<120 {
            let offset = index * samples
            let input = Array(pcm[offset..<(offset + samples)])
            var row: [String: UInt64] = ["index": UInt64(index), "encode_start": mark()]
            defer { rows.append(row) }
            guard let unit = encoder.encode(input) else { continue }
            row["encoded"] = mark()
            let timestamp = UInt64(offset) * 1_000_000 / UInt64(rate)
            let sealed = try CallFrameCrypto.seal(unit, key: sender, counter: UInt64(index), timestampMicros: timestamp)
            row["sealed"] = mark()
            guard case .opened(let frame) = receiver.open(sealed, timestampMicros: timestamp) else { return XCTFail("Frame would not open") }
            row["opened"] = mark()
            guard let decoded = decoder.decode(frame) else { continue }
            row["decoded"] = mark()
            XCTAssertEqual(decoded.count, samples)
            if decoded.contains(where: { abs(Int($0)) > 512 }) { audible += 1 }
        }
        XCTAssertGreaterThan(audible, 100)
        let data: [String: Any] = ["scenario": "iOS in-process AAC + encrypted frames, synthetic tone, 2 simulated peers",
                                   "clock": "DispatchTime.uptimeNanoseconds relative to start; unpaced processing only",
                                   "rate_hz": Int(rate), "samples_per_frame": samples, "hardware_encoder": encoder.hardware,
                                   "encoder_ready": encoderReady, "decoder_ready": decoderReady, "audible_frames": audible, "frames": rows]
        let attachment = XCTAttachment(data: try JSONSerialization.data(withJSONObject: data, options: [.prettyPrinted, .sortedKeys]), uniformTypeIdentifier: "public.json")
        attachment.name = "ios-native-codec.json"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
#endif
