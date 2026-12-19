#if canImport(AVFAudio)
import AVFAudio
#if SWIFT_PACKAGE
import HappyTestSupport
#endif
@testable import HappyUI
import XCTest

final class DictationMicrophoneTests: XCTestCase {
    #if canImport(UIKit)
    @MainActor
    func testInputOnlySessionIncludesHandsFreeMicrophones() {
        XCTAssertEqual(DictationMicrophone.category, .record)
        XCTAssertEqual(DictationMicrophone.mode, .default)
        XCTAssertEqual(DictationMicrophone.options, [.allowBluetoothHFP])
    }
    #endif

    func testOnlyChangedInputsAndStoppedEnginesNeedANewTap() {
        let car = DictationInput(id: "car", rate: 16_000, channels: 1)
        XCTAssertEqual(car.change(to: car, running: true, interrupted: false), .keep)
        XCTAssertEqual(car.change(to: car, running: false, interrupted: false), .restart)
        for next in [
            DictationInput(id: "phone", rate: 48_000, channels: 2),
            DictationInput(id: "headset", rate: 16_000, channels: 1),
            DictationInput(id: "car", rate: 8_000, channels: 1),
            DictationInput(id: "car", rate: 16_000, channels: 2),
        ] {
            XCTAssertEqual(car.change(to: next, running: true, interrupted: false), .restart)
        }
    }

    func testNoTapOnMissingInputOrInterruption() {
        let phone = DictationInput(id: "phone", rate: 48_000, channels: 1)
        XCTAssertEqual(phone.change(to: phone, running: false, interrupted: true), .stop)
        for next in [
            DictationInput(id: "", rate: 48_000, channels: 1),
            DictationInput(id: "car", rate: 0, channels: 1),
            DictationInput(id: "car", rate: 16_000, channels: 0),
        ] {
            XCTAssertFalse(next.usable)
            XCTAssertEqual(phone.change(to: next, running: true, interrupted: false), .stop)
        }
    }

    func testPCMFormatStaysStableAcrossRouteChanges() throws {
        for (rate, channels) in [(16_000, 1), (48_000, 2)] {
            let first = try tone(rate: Double(rate), channels: AVAudioChannelCount(channels))
            let converter = DictationAudioConverter(format: first.format)
            XCTAssertTrue(converter.convert(first) === first)
            for next in [try tone(rate: 8_000, channels: 1), try tone(rate: 48_000, channels: 2), first] {
                let converted = try XCTUnwrap(converter.convert(next))
                XCTAssertEqual(converted.format, first.format)
                XCTAssertEqual(Double(converted.frameLength) / Double(rate), 1, accuracy: 0.01)
                let samples = try XCTUnwrap(converted.floatChannelData)[0]
                XCTAssertTrue((0..<Int(converted.frameLength)).contains { abs(samples[$0]) > 0.1 })
            }
        }
    }

    #if canImport(UIKit)
    /// The original writer rejected a second input rate and discarded the
    /// entire recording. Exercise the real encoder in both directions.
    func testRecordingSurvivesSwitchBetweenHandsFreeAndStereo() throws {
        let car = try tone(rate: 16_000, channels: 1)
        let phone = try tone(rate: 48_000, channels: 2)
        for buffers in [[car, phone, car], [phone, car, phone]] {
            let url = TestScratch.directory.appendingPathComponent("\(UUID()).m4a")
            defer { try? FileManager.default.removeItem(at: url) }
            let writer = DictationFileWriter(url: url)
            for buffer in buffers { writer.append(buffer) }
            XCTAssertTrue(writer.close())
            let file = try AVAudioFile(forReading: url)
            XCTAssertEqual(file.processingFormat.sampleRate, buffers[0].format.sampleRate)
            XCTAssertEqual(file.processingFormat.channelCount, buffers[0].format.channelCount)
            XCTAssertEqual(Double(file.length) / file.processingFormat.sampleRate, 3, accuracy: 0.1)
        }
    }

    #endif

    private func tone(rate: Double, channels: AVAudioChannelCount) throws -> AVAudioPCMBuffer {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate)))
        buffer.frameLength = buffer.frameCapacity
        let samples = try XCTUnwrap(buffer.floatChannelData)
        for channel in 0..<Int(channels) {
            for frame in 0..<Int(rate) {
                samples[channel][frame] = sin(Float(frame) * 0.1)
            }
        }
        return buffer
    }
}
#endif
