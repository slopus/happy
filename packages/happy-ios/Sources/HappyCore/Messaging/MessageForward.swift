import Foundation
import HappyWire

/// A message waiting over a chat's composer, or on its way there, to be
/// forwarded: whole, so its bar reads at once and the chat shows it where
/// it will land before the server has it.
public struct MessageForward: Codable, Equatable, Sendable {
    public var message: MessagingWire.Message
    /// It stands in a public channel, which the forwarded message names.
    public var isPublic: Bool

    public init(_ message: MessagingWire.Message, isPublic: Bool) {
        self.message = message
        self.isPublic = isPublic
    }

    public var source: MessagingWire.ForwardSource { .init(channelId: message.channelId, messageId: message.id) }

    /// The message as the server will make it in `channelId`: the
    /// forwarder's, with the original's words, files and cards, naming who
    /// wrote it first.
    public func landed(id: String, in channelId: String, by userId: String, at time: Double) -> MessagingWire.Message {
        MessagingWire.Message(
            id: id, channelId: channelId, seq: 0, authorUserId: userId, text: message.text, attachments: message.attachments, createdAt: time, version: "", embeds: message.embeds,
            forwardedFrom: message.forwardedFrom ?? .init(authorUserId: message.authorUserId, agent: message.agent, createdAt: message.createdAt,
                                                          channelId: isPublic ? message.channelId : nil, messageId: isPublic ? message.id : nil)
        )
    }
}
