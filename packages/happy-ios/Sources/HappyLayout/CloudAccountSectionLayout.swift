import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// One account's card on Your servers: whose it is and its controls, then
/// what that account can open, all in one surface so a server never reads
/// as another account's.
///
///     name                       | + | ⋯     at least 56, grows with the
///     detail                     |   |       words; ⋯ over the chevrons
///     ─────────────────────────────────
///     server row
///            ──────────────────────────     from the servers' names
///     server row
///
/// Without servers, the reason (when there is one) and the section's state
/// or action take the rows' place. On a directory confirmed empty the card
/// is its heading alone (`status` nil): the screen says it once.
public struct CloudAccountSectionLayout: Equatable, Sendable {
    public enum Metrics {
        public static let radius: CGFloat = 22
        /// The words' inset, a server row's own.
        public static let padding: CGFloat = CloudServerRowLayout.Metrics.padding
        public static let action: CGFloat = 44
        public static let headerHeight: CGFloat = 56
        /// Over and under the heading's words once they outgrow the header.
        public static let headerPadding: CGFloat = 10
        public static let statusHeight: CGFloat = 52
        public static let noteTop: CGFloat = 14
        /// Where a server's name starts: the rows' separators start there too.
        public static let rowText: CGFloat = padding + CloudServerRowLayout.Metrics.picture + CloudServerRowLayout.Metrics.gap
    }

    public let title, detail, create, more, note, status: CGRect
    /// The header's, then one between each two rows.
    public let separators: [CGRect]
    public let rows: [CGRect]
    public let height: CGFloat

    /// `status`: the state's or action's height, nil to show none; ignored
    /// with rows. `note`: why the account's servers aren't there.
    public init(width: CGFloat, title: Measurable, detail: Measurable? = nil, rowHeights: [CGFloat], note: Measurable? = nil, status: CGFloat? = nil,
                showsCreate: Bool, hairline: CGFloat = 1, rightToLeft: Bool = false) {
        typealias M = Metrics
        func place(_ x: CGFloat, _ y: CGFloat, _ itemWidth: CGFloat, _ height: CGFloat) -> CGRect {
            CGRect(x: rightToLeft ? width - x - itemWidth : x, y: y, width: itemWidth, height: height)
        }
        let action = min(M.action, width / 2)
        let actionsLeft = width - action * (showsCreate ? 2 : 1)
        let textWidth = max(0, actionsLeft - M.padding)
        let titleHeight = title.height(fitting: textWidth)
        let detailHeight = detail?.height(fitting: textWidth) ?? 0
        let header = max(M.headerHeight, titleHeight + detailHeight + 2 * M.headerPadding)
        let textTop = (header - titleHeight - detailHeight) / 2
        self.title = place(M.padding, textTop, textWidth, titleHeight)
        self.detail = detailHeight > 0 ? place(M.padding, textTop + titleHeight, textWidth, detailHeight) : .zero
        let actionTop = (header - M.action) / 2
        more = place(width - action, actionTop, action, M.action)
        create = showsCreate ? place(actionsLeft, actionTop, action, M.action) : .zero

        var y = header
        var lines: [CGRect] = []
        var rows: [CGRect] = []
        var note = note, noteFrame = CGRect.zero, statusFrame = CGRect.zero
        if !rowHeights.isEmpty { note = nil }
        for (index, rowHeight) in rowHeights.enumerated() {
            let inset = index == 0 ? M.padding : M.rowText
            lines.append(place(inset, y, max(0, width - inset), hairline))
            rows.append(CGRect(x: 0, y: y, width: width, height: rowHeight))
            y += rowHeight
        }
        if rowHeights.isEmpty, let status {
            lines.append(place(M.padding, y, max(0, width - M.padding), hairline))
            if let note {
                let noteWidth = max(0, width - 2 * M.padding)
                noteFrame = place(M.padding, y + M.noteTop, noteWidth, note.height(fitting: noteWidth))
                y = noteFrame.maxY
            }
            statusFrame = CGRect(x: 0, y: y, width: width, height: max(M.statusHeight, status))
            y = statusFrame.maxY
        }
        separators = lines
        self.rows = rows
        self.note = noteFrame
        self.status = statusFrame
        height = y
    }
}

/// What scrolls on Your servers: the accounts' cards, further apart than
/// anything inside one, and as far under the screen's line. With every
/// account confirmed empty, a computer over what to do with it comes first,
/// said once, and the cards, headings alone, close up under it.
public struct CloudDirectoryLayout: Equatable, Sendable {
    public enum Metrics {
        public static let sectionGap: CGFloat = 20
        /// With the header's own gap, `sectionGap` under its line.
        public static let top: CGFloat = sectionGap - CloudStageLayout.Metrics.compactContentGap
        public static let emptySectionGap: CGFloat = 8
        public static let art: CGFloat = 112
        public static let artTop: CGFloat = 12
        public static let hintGap: CGFloat = 12
        /// Narrower than the column, so its lines break evenly.
        public static let hintInset: CGFloat = 24
        public static let hintBottom: CGFloat = 28
    }

    /// Zero unless the directory is empty.
    public let art, hint: CGRect
    public let sections: [CGRect]
    public let height: CGFloat

    /// `hint`: what to do on the computer, only when every account has no server.
    public init(width: CGFloat, hint: Measurable?, sections heights: [CGFloat]) {
        typealias M = Metrics
        var y = M.top
        if let hint {
            let side = min(M.art, width)
            art = CGRect(x: (width - side) / 2, y: M.artTop, width: side, height: side)
            let hintWidth = max(0, width - 2 * M.hintInset)
            self.hint = CGRect(x: M.hintInset, y: art.maxY + M.hintGap, width: hintWidth, height: hint.height(fitting: hintWidth))
            y = self.hint.maxY + M.hintBottom
        } else {
            art = .zero
            self.hint = .zero
        }
        let gap = hint == nil ? M.sectionGap : M.emptySectionGap
        var frames: [CGRect] = []
        for height in heights {
            if !frames.isEmpty { y += gap }
            frames.append(CGRect(x: 0, y: y, width: width, height: height))
            y += height
        }
        sections = frames
        height = frames.isEmpty ? 0 : y
    }
}
