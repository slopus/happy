import Foundation
import HappyCrypto

/// One whole WebSocket message from the daemon.
public enum PersonalBrowserSocketMessage: Equatable, Sendable {
    /// A daemon message's JSON.
    case text(Data)
    /// A frame packet.
    case binary(Data)
}

/// A viewer stream as its client sees it: whole messages both ways.
public protocol PersonalBrowserChannel: Sendable {
    /// The next message; nil once the daemon closed the stream normally.
    func receive() async throws -> PersonalBrowserSocketMessage?
    func send(text: Data) async throws
    func close() async
}

public enum PersonalBrowserSocketError: Error, Equatable, Sendable {
    /// A handshake or frame that breaks RFC 6455.
    case protocolViolation
    /// A message larger than any the daemon sends.
    case tooLarge
    /// Nothing, not even a pong, for `PersonalBrowserSocket.silence`.
    case silent
    /// The daemon closed with something other than a normal close.
    case closed(code: UInt16)
}

/// `GET /v0/browser/attach` upgraded, as an RFC 6455 client over any byte
/// stream the agent connection opens (a Tailcat flow, or verified TLS to
/// the daemon's public address): the same streams `WebSocketTunnel` runs
/// on. Unlike a tunnel its messages are the unit: each text message is
/// one daemon message, each binary one a frame packet, so boundaries are
/// kept and fragments joined. Writes are serialized; one read at a time.
/// It pings every 20 seconds and gives up after 45 with nothing heard (the
/// daemon pings every 15 and says `ping` as often).
public final class PersonalBrowserSocket: PersonalBrowserChannel, @unchecked Sendable {
    /// A 2400×1600 JPEG at quality 75 is a few hundred KiB; a 4K one at
    /// 3× stays under this.
    static let maximumMessage = 16 << 20
    static let pingInterval: Duration = .seconds(20)
    static let silence: TimeInterval = 45
    private static let guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

    private let base: any BrowserStream
    private let writer: WebSocketTunnel.Writer
    private let lock = NSLock()
    private var buffer: Data
    private var lastHeard = Date()
    private var ended = false
    private var keepalive: Task<Void, Never>?

    init(base: any BrowserStream, initial: Data, mask: @escaping @Sendable () -> [UInt8]) {
        self.base = base; buffer = initial
        writer = WebSocketTunnel.Writer(base: base, mask: mask)
    }

    deinit { keepalive?.cancel() }

    /// Upgrades `stream` at `path`, the credential in `Authorization` only.
    /// A refusal is thrown as `TunnelRefusal` with its (bounded) body.
    public static func open(_ stream: any BrowserStream, path: String, credential: String, key: Data = OAuthSignInRequest.randomBytes(16),
                            mask: @escaping @Sendable () -> [UInt8] = WebSocketTunnel.randomMask, keepalive: Bool = true) async throws -> PersonalBrowserSocket {
        guard path.hasPrefix("/"), !path.contains(where: { $0 == "\r" || $0 == "\n" || $0 == " " }),
              !credential.contains(where: { $0 == "\r" || $0 == "\n" }) else { throw PersonalBrowserSocketError.protocolViolation }
        let encodedKey = key.base64EncodedString()
        let head = "GET \(path) HTTP/1.1\r\nHost: \(stream.authority)\r\nAuthorization: Bearer \(credential)\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            + "Sec-WebSocket-Key: \(encodedKey)\r\nSec-WebSocket-Version: 13\r\n\r\n"
        try await stream.write(Data(head.utf8))
        let (response, rest) = try await BrowserRelay.head(stream)
        let status = Int(response.line.split(separator: " ").dropFirst().first ?? "") ?? 0
        guard status == 101 else {
            let body = await refusalBody(stream, head: response, initial: rest)
            await stream.close()
            throw TunnelRefusal(status: status, contentType: response.value("content-type"), body: body)
        }
        let accept = Hashing.sha1(Data((encodedKey + guid).utf8)).base64EncodedString()
        guard response.value("upgrade")?.lowercased() == "websocket",
              response.value("connection")?.lowercased().split(separator: ",").contains(where: { $0.trimmingCharacters(in: .whitespaces) == "upgrade" }) == true,
              response.value("sec-websocket-accept") == accept else {
            await stream.close()
            throw PersonalBrowserSocketError.protocolViolation
        }
        let socket = PersonalBrowserSocket(base: stream, initial: rest, mask: mask)
        if keepalive { socket.startKeepalive() }
        return socket
    }

    /// Up to 64 KiB of a refusal's body, within five seconds, so the
    /// daemon's JSON `code` can be read.
    private static func refusalBody(_ stream: any BrowserStream, head: BrowserHTTPHead, initial: Data) async -> Data {
        guard let length = head.value("content-length").flatMap(Int.init).map({ min($0, 65536) }) else { return Data(initial.prefix(65536)) }
        var body = initial
        let deadline = Date().addingTimeInterval(5)
        while body.count < length, Date() < deadline {
            guard let bytes = try? await stream.read(maximumBytes: 65536), !bytes.isEmpty else { break }
            body.append(bytes)
        }
        return Data(body.prefix(length))
    }

    private func startKeepalive() {
        keepalive = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.pingInterval)
                guard let self, !Task.isCancelled else { return }
                if Date().timeIntervalSince(self.heard) > Self.silence {
                    await self.base.close()
                    return
                }
                try? await self.writer.send(opcode: 0x9, payload: Data())
            }
        }
    }

    private var heard: Date { lock.withLock { lastHeard } }

    public func receive() async throws -> PersonalBrowserSocketMessage? {
        var opcode: UInt8?
        var message = Data()
        while true {
            if lock.withLock({ ended }) { return nil }
            guard let frame = try await nextFrame() else {
                lock.withLock { ended = true }
                if opcode != nil { throw PersonalBrowserSocketError.protocolViolation }
                return nil
            }
            lock.withLock { lastHeard = Date() }
            switch frame.opcode {
            case 0x1, 0x2:
                guard opcode == nil else { throw PersonalBrowserSocketError.protocolViolation }
                if frame.fin { return frame.opcode == 0x1 ? .text(frame.payload) : .binary(frame.payload) }
                opcode = frame.opcode
                message = frame.payload
            case 0x0:
                guard let started = opcode else { throw PersonalBrowserSocketError.protocolViolation }
                guard message.count + frame.payload.count <= Self.maximumMessage else { throw PersonalBrowserSocketError.tooLarge }
                message.append(frame.payload)
                if frame.fin { return started == 0x1 ? .text(message) : .binary(message) }
            case 0x8:
                let code = frame.payload.count >= 2 ? UInt16(frame.payload[frame.payload.startIndex]) << 8 | UInt16(frame.payload[frame.payload.startIndex + 1]) : 1005
                lock.withLock { ended = true }
                try? await writer.send(opcode: 0x8, payload: Data([0x03, 0xE8]))
                await base.close()
                if code == 1000 || code == 1005 { return nil }
                throw PersonalBrowserSocketError.closed(code: code)
            case 0x9: try await writer.send(opcode: 0xA, payload: frame.payload)
            case 0xA: break
            default:
                try? await writer.send(opcode: 0x8, payload: Data([0x03, 0xEA]))
                await base.close()
                throw PersonalBrowserSocketError.protocolViolation
            }
        }
    }

    /// The next whole frame, or nil when the connection ended between frames.
    private func nextFrame() async throws -> Frame? {
        while true {
            if let frame = try lock.withLock({ try Self.parse(&buffer) }) { return frame }
            let bytes: Data
            do { bytes = try await base.read(maximumBytes: 65536) }
            catch {
                if Date().timeIntervalSince(heard) > Self.silence { throw PersonalBrowserSocketError.silent }
                throw error
            }
            if bytes.isEmpty {
                if Date().timeIntervalSince(heard) > Self.silence { throw PersonalBrowserSocketError.silent }
                if lock.withLock({ buffer.isEmpty }) { return nil }
                throw PersonalBrowserSocketError.protocolViolation
            }
            lock.withLock { buffer.append(bytes) }
        }
    }

    struct Frame: Equatable {
        var fin: Bool
        var opcode: UInt8
        var payload: Data
    }

    /// One frame off the front of `buffer`. Server frames are never masked;
    /// control frames are short and whole.
    static func parse(_ buffer: inout Data) throws -> Frame? {
        let bytes = [UInt8](buffer.prefix(10))
        guard bytes.count >= 2 else { return nil }
        let fin = bytes[0] & 0x80 != 0
        let opcode = bytes[0] & 0x0F
        guard bytes[0] & 0x70 == 0, bytes[1] & 0x80 == 0 else { throw PersonalBrowserSocketError.protocolViolation }
        if opcode >= 0x8 { guard fin, bytes[1] & 0x7F <= 125 else { throw PersonalBrowserSocketError.protocolViolation } }
        var length = Int(bytes[1] & 0x7F)
        var offset = 2
        if length == 126 {
            guard bytes.count >= 4 else { return nil }
            length = Int(bytes[2]) << 8 | Int(bytes[3]); offset = 4
        } else if length == 127 {
            guard bytes.count >= 10 else { return nil }
            var value: UInt64 = 0
            for index in 2..<10 { value = value << 8 | UInt64(bytes[index]) }
            guard value <= UInt64(maximumMessage) else { throw PersonalBrowserSocketError.tooLarge }
            length = Int(value); offset = 10
        }
        guard length <= maximumMessage else { throw PersonalBrowserSocketError.tooLarge }
        guard buffer.count >= offset + length else { return nil }
        let start = buffer.startIndex + offset
        let payload = Data(buffer[start..<start + length])
        buffer = Data(buffer[(start + length)...])
        return Frame(fin: fin, opcode: opcode, payload: payload)
    }

    /// One text message, unfragmented (the daemon takes up to 1 MiB).
    public func send(text: Data) async throws {
        try await writer.send(opcode: 0x1, payload: text)
    }

    public func close() async {
        keepalive?.cancel()
        lock.withLock { ended = true }
        try? await writer.send(opcode: 0x8, payload: Data([0x03, 0xE8]))
        await base.close()
    }
}
