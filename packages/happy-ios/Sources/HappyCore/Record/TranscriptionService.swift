import Foundation

/// Where a recording is turned into words: on the phone (Apple's speech
/// recognition, nothing leaves the device) or by a transcription service
/// the person set up (OpenAI's `POST /v1/audio/transcriptions` shape,
/// which OpenAI, Groq, whisper.cpp's server, Speaches and self-hosted
/// gateways share). The service is used only when it is chosen here; the
/// app never switches between the two on its own.
public enum DictationBackend: String, CaseIterable, Sendable {
    case device
    case service
}

/// A transcription service as the person set it up, valid enough to send to.
public struct TranscriptionService: Equatable, Sendable {
    /// The service's base: the request goes to `<base>/v1/audio/transcriptions`
    /// unless the base already ends in `/v1`.
    public var baseURL: URL
    /// The `model` field. Services map it to what they run.
    public var model: String
    /// The bearer key, when the service wants one. Kept in the Keychain,
    /// never in settings or logs.
    public var apiKey: String?

    public init(baseURL: URL, model: String, apiKey: String?) {
        self.baseURL = baseURL
        self.model = model
        self.apiKey = apiKey
    }

    public static let defaultModel = "whisper-1"

    public var endpoint: URL { endpoint("audio/transcriptions") }
    public var modelsEndpoint: URL { endpoint("models") }

    private func endpoint(_ resource: String) -> URL {
        var base = baseURL.absoluteString
        while base.hasSuffix("/") { base.removeLast() }
        if !base.hasSuffix("/v1") { base += "/v1" }
        return URL(string: "\(base)/\(resource)") ?? baseURL
    }

    fileprivate var headers: [String: String] {
        var headers = ["Accept": "application/json"]
        if let key = apiKey, !key.isEmpty { headers["Authorization"] = "Bearer \(key)" }
        return headers
    }

    /// The base URL as typed, if it is one the app sends audio to: https,
    /// or http to this device or a host on the local network (`.local`,
    /// a private or loopback address). No query, fragment or credentials.
    public static func baseURL(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host, !host.isEmpty,
              components.query == nil, components.fragment == nil,
              components.user == nil, components.password == nil
        else { return nil }
        switch scheme {
        case "https": break
        case "http": guard isLocal(host) else { return nil }
        default: return nil
        }
        return components.url
    }

    static func isLocal(_ host: String) -> Bool {
        let host = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if host == "localhost" || host.hasSuffix(".local") || host == "::1" { return true }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count == 4, labels.allSatisfy({ !$0.isEmpty && $0.count <= 3 && $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }) else { return false }
        let parts = labels.compactMap { Int($0) }
        guard parts.count == 4, parts.allSatisfy({ (0...255).contains($0) }) else { return false }
        switch (parts[0], parts[1]) {
        case (10, _), (127, _), (192, 168): return true
        case (172, let b): return (16...31).contains(b)
        case (100, let b): return (64...127).contains(b)
        default: return false
        }
    }
}

/// Settings › Agents › Dictation, for this device whatever account is
/// signed in: which backend the next recording uses, and the service's
/// address and model. The service's key is in `TranscriptionKeyStore`.
public final class DictationSettings: Sendable {
    private let storage: KeyValueStore
    private let keys: TranscriptionKeyStore

    public init(storage: KeyValueStore, keys: TranscriptionKeyStore) {
        self.storage = storage
        self.keys = keys
    }

    /// The pick, as stored. The service runs only when `service` is set
    /// up too; `active` says what a recording actually uses.
    public var backend: DictationBackend {
        get { storage.string(forKey: Keys.backend).flatMap(DictationBackend.init(rawValue:)) ?? .device }
        set { storage.set(newValue == .device ? nil : newValue.rawValue, forKey: Keys.backend) }
    }

    /// The base URL as entered; empty when none. The key belongs to the
    /// server it was entered for, kept with it in the same Keychain item:
    /// another scheme, host or port deletes it, and even a key the
    /// Keychain kept is never sent anywhere but where it was entered for.
    public var serviceURL: String {
        get { storage.string(forKey: Keys.url) ?? "" }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            // Best effort: a key that stays is still only sent to its own
            // origin (`configuredService`).
            if let entry = try? keys.entry(), entry.origin != Self.origin(trimmed) { keys.remove() }
            storage.set(trimmed.isEmpty ? nil : trimmed, forKey: Keys.url)
        }
    }

    static func origin(_ text: String) -> String? {
        guard let url = TranscriptionService.baseURL(text), let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let scheme = components.scheme?.lowercased() ?? ""
        let port = components.port ?? (scheme == "https" ? 443 : 80)
        return "\(scheme)://\(components.host?.lowercased() ?? ""):\(port)"
    }

    public var model: String {
        get { storage.string(forKey: Keys.model) ?? TranscriptionService.defaultModel }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            storage.set(trimmed.isEmpty || trimmed == TranscriptionService.defaultModel ? nil : trimmed, forKey: Keys.model)
        }
    }

    /// A key entered for this address.
    public var hasKey: Bool {
        guard let origin = Self.origin(serviceURL), let entry = try? keys.entry() else { return false }
        return entry.origin == origin
    }

    /// A key needs an address: it is saved with it, for it alone.
    public struct NoAddress: Error {}

    public func setKey(_ key: String?) throws {
        let trimmed = key?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if trimmed.isEmpty { return keys.remove() }
        guard let origin = Self.origin(serviceURL) else { throw NoAddress() }
        try keys.save(trimmed, origin: origin)
    }

    /// The key, only when it was entered for this origin.
    private func key(for origin: String) -> String? {
        guard let entry = try? keys.entry(), entry.origin == origin else { return nil }
        return entry.key
    }

    /// The service as set up, chosen or not; nil without a valid address.
    public var configuredService: TranscriptionService? {
        let address = serviceURL
        guard let url = TranscriptionService.baseURL(address), let origin = Self.origin(address) else { return nil }
        return TranscriptionService(baseURL: url, model: model, apiKey: key(for: origin))
    }

    /// Whether a service's words go out on release as they are (the phone's
    /// gesture) or come as a draft to look over first; off by default, as
    /// the words arrive only after the stop, unheard.
    public var sendsRightAway: Bool {
        get { storage.string(forKey: Keys.sendsRightAway) == "1" }
        set { storage.set(newValue ? "1" : nil, forKey: Keys.sendsRightAway) }
    }

    /// Whether words go out at once: the gesture said send, and they were
    /// heard on the phone or the service is set to send right away.
    public static func sends(gestureSends: Bool, viaService: Bool, serviceSends: Bool) -> Bool {
        gestureSends && (!viaService || serviceSends)
    }

    /// What the next recording uses: the service only when it is chosen
    /// and has a valid address, the phone otherwise.
    public var active: TranscriptionService? {
        backend == .service ? configuredService : nil
    }

    private enum Keys {
        static let backend = "dictation.backend"
        static let url = "dictation.service.url"
        static let model = "dictation.service.model"
        static let sendsRightAway = "dictation.service.sendsRightAway"
    }
}

/// The service's key with the origin it was entered for, both in one generic-password item of the app's own (service
/// `happy-ios:transcription`), this device only: one write changes both.
public struct TranscriptionKeyStore: Sendable {
    public static let service = "happy-ios:transcription"
    private static let query = KeychainItemQuery(service: service, account: Data("api-key".utf8), generic: Data("api-key".utf8))
    private let backend: any KeychainBackend

    public struct Entry: Codable, Equatable, Sendable {
        public var origin: String
        public var key: String
    }

    public init(backend: any KeychainBackend) { self.backend = backend }

    /// Nil when there is none, or what is there can't be read as one.
    public func entry() throws -> Entry? {
        guard let data = try backend.copyData(Self.query),
              let entry = try? JSONDecoder().decode(Entry.self, from: data), !entry.key.isEmpty else { return nil }
        return entry
    }

    public func save(_ key: String, origin: String) throws {
        guard let data = try? JSONEncoder().encode(Entry(origin: origin, key: key)) else { return }
        if try backend.add(Self.query, data: data, accessibility: .afterFirstUnlockThisDeviceOnly) == .duplicate {
            try backend.update(Self.query, data: data, accessibility: .afterFirstUnlockThisDeviceOnly)
        }
    }

    public func remove() { backend.delete(Self.query) }
}

/// Why a service didn't give words back. Each says what the person can do;
/// none carries what was said, the key or the address.
public enum TranscriptionFailure: Error, Equatable, Sendable {
    /// No connection, or the service's host can't be reached.
    case unreachable
    case timedOut
    /// 401 or 403: the key is missing or wrong.
    case unauthorized
    /// 413: the recording is larger than the service takes.
    case tooLarge
    /// 5xx.
    case serverError(Int)
    /// Any other answer that isn't a transcript.
    case rejected(Int)
    /// A 2xx without readable text.
    case malformed
    /// Stopped by the person or because the chat went away.
    case cancelled
}

/// Keep the full set for checking custom names, even on OpenAI where
/// the picker hides chat models. A successful empty list is meaningful.
public struct TranscriptionModels: Sendable {
    public let ids: Set<String>
    public let choices: [String]

    init(body: Data, baseURL: URL) throws(TranscriptionFailure) {
        struct List: Decodable {
            struct Model: Decodable { let id: String }
            let data: [Model]
        }
        guard let list = try? JSONDecoder().decode(List.self, from: body) else { throw .malformed }
        let names = list.data.map { $0.id.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard names.allSatisfy({ !$0.isEmpty && $0.rangeOfCharacter(from: .controlCharacters) == nil }) else { throw .malformed }
        ids = Set(names)
        let openAI = baseURL.host?.lowercased() == "api.openai.com"
        choices = ids.filter { id in
            !openAI || id.lowercased().contains("whisper") || id.lowercased().contains("transcribe")
        }.sorted()
    }
}

/// Requests to an OpenAI-compatible transcription endpoint.
public struct TranscriptionClient: Sendable {
    public static let defaultTimeout: Duration = .seconds(60)

    private let transport: any HTTPTransport
    private let timeout: Duration

    public init(transport: any HTTPTransport, timeout: Duration = Self.defaultTimeout) {
        self.transport = transport
        self.timeout = timeout
    }

    /// The words in `audio`, a whole file (`fileName` gives its type).
    /// `language` is an ISO-639-1 hint; nil lets the service detect it.
    /// An empty string means the service heard nothing.
    public func transcribe(_ audio: Data, fileName: String, mimeType: String, language: String?, service: TranscriptionService) async throws(TranscriptionFailure) -> String {
        let request = Self.request(audio, fileName: fileName, mimeType: mimeType, language: language, service: service, boundary: "happy-\(UUID().uuidString)")
        let body = try await send(request, timeout: timeout)
        struct Answer: Decodable { var text: String }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: body) else { throw .malformed }
        return answer.text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public func models(_ service: TranscriptionService) async throws(TranscriptionFailure) -> TranscriptionModels {
        let request = HTTPRequest(method: "GET", url: service.modelsEndpoint, headers: service.headers)
        let body = try await send(request, timeout: min(timeout, .seconds(5)))
        return try TranscriptionModels(body: body, baseURL: service.baseURL)
    }

    private func send(_ request: HTTPRequest, timeout: Duration) async throws(TranscriptionFailure) -> Data {
        do {
            let response = try await response(request, timeout: timeout)
            return try Self.body(response)
        } catch let failure as TranscriptionFailure {
            throw failure
        } catch {
            throw Self.failure(error)
        }
    }

    private func response(_ request: HTTPRequest, timeout: Duration) async throws -> HTTPResponse {
        let transport = transport
        return try await withThrowingTaskGroup(of: HTTPResponse?.self) { group in
            group.addTask { try await transport.send(request) }
            group.addTask {
                try await Task.sleep(for: timeout)
                return nil
            }
            defer { group.cancelAll() }
            guard let first = try await group.next() else { throw TranscriptionFailure.cancelled }
            guard let response = first else { throw TranscriptionFailure.timedOut }
            return response
        }
    }

    static func request(_ audio: Data, fileName: String, mimeType: String, language: String?, service: TranscriptionService, boundary: String) -> HTTPRequest {
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        field("model", service.model)
        field("response_format", "json")
        if let language, !language.isEmpty { field("language", language) }
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(fileName)\"\r\nContent-Type: \(mimeType)\r\n\r\n".utf8))
        body.append(audio)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        var headers = service.headers
        headers["Content-Type"] = "multipart/form-data; boundary=\(boundary)"
        return HTTPRequest(method: "POST", url: service.endpoint, headers: headers, body: body)
    }

    private static func body(_ response: HTTPResponse) throws(TranscriptionFailure) -> Data {
        switch response.status {
        case 200..<300: return response.body
        case 401, 403: throw .unauthorized
        case 408, 504: throw .timedOut
        case 413: throw .tooLarge
        case 500..<600: throw .serverError(response.status)
        default: throw .rejected(response.status)
        }
    }

    static func failure(_ error: any Error) -> TranscriptionFailure {
        if error is CancellationError { return .cancelled }
        guard let error = error as? URLError else { return .unreachable }
        switch error.code {
        case .cancelled: return .cancelled
        case .timedOut: return .timedOut
        default: return .unreachable
        }
    }

    /// Half a second of silence as a 16 kHz mono WAV: what Test connection
    /// sends, so the check goes the whole way without saying anything.
    public static let probeAudio: Data = {
        let samples = 8_000
        let dataSize = UInt32(samples * 2)
        var data = Data()
        func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(Data("RIFF".utf8)); append(UInt32(36) + dataSize)
        data.append(Data("WAVEfmt ".utf8)); append(UInt32(16)); append(UInt16(1)); append(UInt16(1))
        append(UInt32(16_000)); append(UInt32(32_000)); append(UInt16(2)); append(UInt16(16))
        data.append(Data("data".utf8)); append(dataSize)
        data.append(Data(count: Int(dataSize)))
        return data
    }()

    /// Sends the probe: the service answered as one should when this
    /// returns. Its words, if any, are dropped.
    public func check(_ service: TranscriptionService) async throws(TranscriptionFailure) {
        _ = try await transcribe(Self.probeAudio, fileName: "probe.wav", mimeType: "audio/wav", language: nil, service: service)
    }
}

/// Which recording a late answer belongs to. Each recording takes a
/// ticket; cancelling, leaving the chat or starting another one makes the
/// earlier tickets stale, and a stale ticket's words go nowhere.
public struct DictationDelivery: Equatable, Sendable {
    public private(set) var current = 0

    public init() {}

    public mutating func begin() -> Int {
        current += 1
        return current
    }

    public mutating func revoke() {
        current += 1
    }

    public func accepts(_ ticket: Int) -> Bool { ticket == current }
}
