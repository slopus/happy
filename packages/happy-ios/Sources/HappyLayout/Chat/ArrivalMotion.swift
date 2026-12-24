import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// How a message someone else sent, a person's or an agent's, comes in
/// while the reader follows the newest: it grows out of its sender's side,
/// from its foot, as the rows above make room. A reply that streams grows
/// once, as its first words show, never again as more come. The person's
/// own sends fly in from the composer instead (`SendFlightLayout`).
public enum ArrivalMotion {
    /// Its size as it starts, against its own.
    public static let startScale: CGFloat = 0.86
    /// The spring it grows on: about 0.4 s, a hint of overshoot.
    public static let stiffness: CGFloat = 340
    public static let damping: CGFloat = 26
    /// How long it takes to show.
    public static let fadeDuration: Double = 0.16
    /// Each arrival after the first, in the same pass, starts this much later.
    public static let stagger: Double = 0.05
    /// More arriving at once is a catch-up (a reconnect, a jump): nothing grows.
    public static let maxRows = 4

    /// Which of the newest rows (oldest first, the last `maxRows + 1` are
    /// enough) grow in, by ID, with their delays: those that `grows`
    /// (another person's or an agent's message) after the newest row already `known`,
    /// and none at all on a first pass or a catch-up.
    public static func arrivals(_ rows: [(id: String, grows: Bool, known: Bool)]) -> [String: Double] {
        guard let lastKnown = rows.lastIndex(where: \.known) else { return [:] }
        let new = rows[(lastKnown + 1)...]
        guard !new.isEmpty, new.count <= maxRows else { return [:] }
        var delays: [String: Double] = [:]
        for (index, row) in new.filter(\.grows).enumerated() { delays[row.id] = Double(index) * stagger }
        return delays
    }

    /// The transform it starts at, on a layer `size` big, as a layer's
    /// transform is applied, about its centre: scaled about the leading
    /// corner (the sender's side) of its foot, which stays put. The foot is
    /// what of it shows, `foot` down (a streaming reply's first words show
    /// on a layer as tall as all of it); the layer's own foot by default.
    public static func startTransform(size: CGSize, foot: CGFloat? = nil) -> CGAffineTransform {
        let shrink = 1 - startScale
        let pivot = CGPoint(x: -size.width / 2, y: (foot ?? size.height) - size.height / 2)
        return CGAffineTransform(a: startScale, b: 0, c: 0, d: startScale, tx: pivot.x * shrink, ty: pivot.y * shrink)
    }
}
