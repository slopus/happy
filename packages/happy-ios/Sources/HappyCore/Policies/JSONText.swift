import Foundation
import HappyWire

/// JSON as it was written: every number, string and key in its own words,
/// keys in their order, a key given twice given twice. `JSONValue` keeps
/// numbers as doubles, so 12345678901234567890 would come back rounded and
/// 1.0 as 1; what a person reads or copies as the server's own goes
/// through this. Nothing in it is understood, only where each value starts
/// and ends.
public indirect enum JSONText: Equatable, Sendable {
    public struct Member: Equatable, Sendable {
        /// With its quotes and escapes.
        public var key: String
        public var value: JSONText
    }

    /// A number, a string with its quotes, `true`, `false` or `null`.
    case token(String)
    case array([JSONText])
    case object([Member])

    public struct Invalid: Error {}

    public static func parse(_ data: Data) throws -> JSONText {
        var reader = Reader(bytes: [UInt8](data))
        let value = try reader.value(depth: 0)
        reader.skipSpace()
        guard reader.at == reader.bytes.count else { throw Invalid() }
        return value
    }

    /// Two spaces a level, as people write JSON.
    public var pretty: String {
        var text = ""
        write(to: &text, indent: 0)
        return text
    }

    private func write(to text: inout String, indent: Int) {
        func line(_ level: Int) { text += "\n" + String(repeating: "  ", count: level) }
        switch self {
        case .token(let token): text += token
        case .array(let values):
            guard !values.isEmpty else { text += "[]"; return }
            text += "["
            for (index, value) in values.enumerated() {
                if index > 0 { text += "," }
                line(indent + 1)
                value.write(to: &text, indent: indent + 1)
            }
            line(indent)
            text += "]"
        case .object(let members):
            guard !members.isEmpty else { text += "{}"; return }
            text += "{"
            for (index, member) in members.enumerated() {
                if index > 0 { text += "," }
                line(indent + 1)
                text += member.key + ": "
                member.value.write(to: &text, indent: indent + 1)
            }
            line(indent)
            text += "}"
        }
    }

    /// As a `JSONValue`, with each `key`'s value (but null) as its `pretty`
    /// text: a string is kept on the phone as it is, a number isn't.
    func value(keepingText key: String) throws -> JSONValue {
        switch self {
        case .token(let token): return try JSONValue.decode(Data(token.utf8))
        case .array(let values): return .array(try values.map { try $0.value(keepingText: key) })
        case .object(let members):
            var fields: [String: JSONValue] = [:]
            for member in members {
                guard let name = try JSONValue.decode(Data(member.key.utf8)).stringValue else { throw Invalid() }
                // A key given twice keeps its first value, as `JSONValue` does.
                guard fields[name] == nil else { continue }
                fields[name] = name == key && member.value != .token("null") ? .string(member.value.pretty) : try member.value.value(keepingText: key)
            }
            return .object(fields)
        }
    }

    private struct Reader {
        let bytes: [UInt8]
        var at = 0

        init(bytes: [UInt8]) { self.bytes = bytes }

        mutating func skipSpace() {
            while at < bytes.count, [0x20, 0x0A, 0x0D, 0x09].contains(bytes[at]) { at += 1 }
        }

        /// Takes `character` after any space, if it is next.
        private mutating func take(_ character: Character) -> Bool {
            skipSpace()
            guard at < bytes.count, bytes[at] == character.asciiValue else { return false }
            at += 1
            return true
        }

        mutating func value(depth: Int) throws -> JSONText {
            guard depth < 512 else { throw Invalid() }
            if take("{") {
                var members: [Member] = []
                if take("}") { return .object(members) }
                repeat {
                    let key = try string()
                    guard take(":") else { throw Invalid() }
                    members.append(Member(key: key, value: try value(depth: depth + 1)))
                } while take(",")
                guard take("}") else { throw Invalid() }
                return .object(members)
            }
            if take("[") {
                var values: [JSONText] = []
                if take("]") { return .array(values) }
                repeat { values.append(try value(depth: depth + 1)) } while take(",")
                guard take("]") else { throw Invalid() }
                return .array(values)
            }
            guard at < bytes.count else { throw Invalid() }
            if bytes[at] == UInt8(ascii: "\"") { return .token(try string()) }
            // A number or a word, to whatever ends it.
            let start = at
            while at < bytes.count, !Self.ends(bytes[at]) { at += 1 }
            let token = String(decoding: bytes[start..<at], as: UTF8.self)
            _ = try JSONValue.decode(Data(token.utf8))
            return .token(token)
        }

        private static func ends(_ byte: UInt8) -> Bool {
            switch byte {
            case 0x20, 0x0A, 0x0D, 0x09, UInt8(ascii: ","), UInt8(ascii: "]"), UInt8(ascii: "}"): true
            default: false
            }
        }

        private mutating func string() throws -> String {
            skipSpace()
            guard at < bytes.count, bytes[at] == UInt8(ascii: "\"") else { throw Invalid() }
            let start = at
            at += 1
            while at < bytes.count, bytes[at] != UInt8(ascii: "\"") { at += bytes[at] == UInt8(ascii: "\\") ? 2 : 1 }
            guard at < bytes.count, let text = String(bytes: bytes[start...at], encoding: .utf8) else { throw Invalid() }
            at += 1
            return text
        }
    }
}
