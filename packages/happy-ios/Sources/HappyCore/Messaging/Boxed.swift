/// A value kept behind one reference: for a large one that few of its many
/// holders have, such as the message a chat row forwards, so the rest stay
/// as small, on the stack too, as without it. Coded as the value itself.
indirect enum Boxed<Value> {
    case value(Value)

    var value: Value {
        get { switch self { case .value(let value): value } }
        set { self = .value(newValue) }
    }
}

extension Boxed: Equatable where Value: Equatable {}
extension Boxed: Sendable where Value: Sendable {}
extension Boxed: Encodable where Value: Encodable {
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}
extension Boxed: Decodable where Value: Decodable {
    init(from decoder: Decoder) throws { self = .value(try Value(from: decoder)) }
}
