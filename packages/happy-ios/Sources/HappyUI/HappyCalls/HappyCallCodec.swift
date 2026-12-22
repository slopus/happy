#if canImport(UIKit)
import AudioToolbox
import Foundation

/// A call's audio codecs on AudioToolbox: AAC-LC out through the platform's
/// hardware encoder (the software one only where there is none, as on the
/// simulator), and AAC-LC or Opus in, whichever a peer's catalog names (Linux
/// desktops send Opus). Everything is 48 kHz mono, as the call runs.
enum HappyCallCodec {
    static let sampleRate: Double = 48_000
    /// One AAC-LC access unit.
    static let aacFrameSamples = 1024
    static let aacBitrate: UInt32 = 64_000

    /// AAC-LC at 48 kHz mono's AudioSpecificConfig: object type 2, frequency
    /// index 3, one channel. The catalog's description, `1188`, as the
    /// desktop's.
    static let audioSpecificConfig = Data([0x11, 0x88])

    /// 16-bit mono PCM at the call's rate: what the encoder takes and the decoders give.
    static var pcm: AudioStreamBasicDescription {
        AudioStreamBasicDescription(mSampleRate: sampleRate, mFormatID: kAudioFormatLinearPCM,
                                    mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
                                    mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2, mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
    }

    struct Failure: Error, CustomStringConvertible {
        let what: String
        let status: OSStatus
        var description: String { "\(what) (\(status))" }
    }

    static func check(_ status: OSStatus, _ what: String) throws {
        guard status == noErr else { throw Failure(what: what, status: status) }
    }
}

/// AAC-LC, 64 kb/s, 1024 samples a frame, raw access units (no ADTS), from
/// the hardware encoder where the device has one.
final class HappyCallAACEncoder {
    private var converter: AudioConverterRef?
    /// Whether the converter runs on the hardware codec.
    let hardware: Bool
    /// The frame being encoded, at a stable address the converter reads from.
    private let input = UnsafeMutablePointer<Int16>.allocate(capacity: HappyCallCodec.aacFrameSamples)
    private var inputReady = false
    private var output = [UInt8](repeating: 0, count: 2048)

    init() throws {
        var source = HappyCallCodec.pcm
        var destination = AudioStreamBasicDescription(mSampleRate: HappyCallCodec.sampleRate, mFormatID: kAudioFormatMPEG4AAC,
                                                      mFormatFlags: UInt32(MPEG4ObjectID.AAC_LC.rawValue), mBytesPerPacket: 0,
                                                      mFramesPerPacket: UInt32(HappyCallCodec.aacFrameSamples), mBytesPerFrame: 0,
                                                      mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
        var made: AudioConverterRef?
        var hardware = false
        for manufacturer in [kAppleHardwareAudioCodecManufacturer, kAppleSoftwareAudioCodecManufacturer] {
            var description = AudioClassDescription(mType: kAudioEncoderComponentType, mSubType: kAudioFormatMPEG4AAC, mManufacturer: manufacturer)
            if AudioConverterNewSpecific(&source, &destination, 1, &description, &made) == noErr, made != nil {
                hardware = manufacturer == kAppleHardwareAudioCodecManufacturer
                break
            }
            made = nil
        }
        guard let made else { throw HappyCallCodec.Failure(what: "No AAC encoder", status: -1) }
        converter = made
        self.hardware = hardware
        var bitrate = HappyCallCodec.aacBitrate
        try HappyCallCodec.check(AudioConverterSetProperty(made, kAudioConverterEncodeBitRate, UInt32(MemoryLayout<UInt32>.size), &bitrate), "AAC bitrate")
    }

    deinit {
        if let converter { AudioConverterDispose(converter) }
        input.deallocate()
    }

    /// One access unit for exactly 1024 samples.
    func encode(_ samples: [Int16]) -> Data? {
        guard let converter, samples.count == HappyCallCodec.aacFrameSamples else { return nil }
        samples.withUnsafeBufferPointer { input.update(from: $0.baseAddress!, count: samples.count) }
        inputReady = true
        var packets: UInt32 = 1
        var description = AudioStreamPacketDescription()
        let produced: Data? = output.withUnsafeMutableBytes { raw in
            var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
            let status = AudioConverterFillComplexBuffer(converter, { _, count, data, _, user in
                let encoder = Unmanaged<HappyCallAACEncoder>.fromOpaque(user!).takeUnretainedValue()
                guard encoder.inputReady else {
                    count.pointee = 0
                    return 1 // no more for now: the next frame comes with the next call
                }
                data.pointee.mNumberBuffers = 1
                data.pointee.mBuffers.mNumberChannels = 1
                data.pointee.mBuffers.mData = UnsafeMutableRawPointer(encoder.input)
                data.pointee.mBuffers.mDataByteSize = UInt32(HappyCallCodec.aacFrameSamples * 2)
                count.pointee = UInt32(HappyCallCodec.aacFrameSamples)
                encoder.inputReady = false
                return noErr
            }, Unmanaged.passUnretained(self).toOpaque(), &packets, &list, &description)
            guard status == noErr || status == 1, packets > 0 else { return nil }
            return Data(bytes: raw.baseAddress!, count: Int(list.mBuffers.mDataByteSize))
        }
        return produced
    }
}

/// Decodes one peer's AAC-LC or Opus into 48 kHz mono 16-bit samples.
final class HappyCallDecoder {
    private var converter: AudioConverterRef?
    /// The packet being decoded, at a stable address the converter reads from.
    private let packet = UnsafeMutableRawPointer.allocate(byteCount: 8192, alignment: 16)
    private var packetSize = 0
    private let packetDescription = UnsafeMutablePointer<AudioStreamPacketDescription>.allocate(capacity: 1)
    private let framesPerPacket: Int
    private var output: [Int16]

    /// `codec` as the catalog names it (`mp4a.40.2`, `opus`); `description`
    /// its AudioSpecificConfig or OpusHead. Nil for a codec this can't decode.
    init?(codec: String, sampleRate: Double, channels: UInt32, description: Data?) {
        var source: AudioStreamBasicDescription
        if codec.hasPrefix("mp4a.40.") {
            framesPerPacket = HappyCallCodec.aacFrameSamples
            source = AudioStreamBasicDescription(mSampleRate: sampleRate, mFormatID: kAudioFormatMPEG4AAC, mFormatFlags: UInt32(MPEG4ObjectID.AAC_LC.rawValue),
                                                 mBytesPerPacket: 0, mFramesPerPacket: UInt32(framesPerPacket), mBytesPerFrame: 0,
                                                 mChannelsPerFrame: channels, mBitsPerChannel: 0, mReserved: 0)
        } else if codec == "opus" {
            // Up to 120 ms per packet; 20 ms in practice.
            framesPerPacket = 960
            source = AudioStreamBasicDescription(mSampleRate: 48_000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
                                                 mFramesPerPacket: UInt32(framesPerPacket), mBytesPerFrame: 0, mChannelsPerFrame: channels,
                                                 mBitsPerChannel: 0, mReserved: 0)
        } else {
            return nil
        }
        var destination = HappyCallCodec.pcm
        var made: AudioConverterRef?
        guard AudioConverterNew(&source, &destination, &made) == noErr, let made else { return nil }
        converter = made
        output = [Int16](repeating: 0, count: 5760)
        if codec.hasPrefix("mp4a."), let description, !description.isEmpty {
            // Raw AAC needs no cookie for AAC-LC; one the converter refuses is left out.
            var cookie = description
            _ = cookie.withUnsafeMutableBytes { bytes in
                AudioConverterSetProperty(made, kAudioConverterDecompressionMagicCookie, UInt32(bytes.count), bytes.baseAddress!)
            }
        }
    }

    deinit {
        if let converter { AudioConverterDispose(converter) }
        packet.deallocate()
        packetDescription.deallocate()
    }

    /// The samples one packet holds, or nil for one that doesn't decode.
    func decode(_ payload: Data) -> [Int16]? {
        guard let converter, !payload.isEmpty, payload.count <= 8192 else { return nil }
        payload.withUnsafeBytes { packet.copyMemory(from: $0.baseAddress!, byteCount: payload.count) }
        packetSize = payload.count
        packetDescription.pointee = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(payload.count))
        var frames = UInt32(output.count)
        let status: OSStatus = output.withUnsafeMutableBytes { raw in
            var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
            return AudioConverterFillComplexBuffer(converter, { _, count, data, descriptions, user in
                let decoder = Unmanaged<HappyCallDecoder>.fromOpaque(user!).takeUnretainedValue()
                guard decoder.packetSize > 0 else {
                    count.pointee = 0
                    return 1
                }
                data.pointee.mNumberBuffers = 1
                data.pointee.mBuffers.mNumberChannels = 1
                data.pointee.mBuffers.mData = decoder.packet
                data.pointee.mBuffers.mDataByteSize = UInt32(decoder.packetSize)
                descriptions?.pointee = decoder.packetDescription
                count.pointee = 1
                decoder.packetSize = 0
                return noErr
            }, Unmanaged.passUnretained(self).toOpaque(), &frames, &list, nil)
        }
        guard status == noErr || status == 1, frames > 0 else { return nil }
        return Array(output[0..<Int(frames)])
    }
}
#endif
