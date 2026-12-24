import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Settings › Usage on a server that lists each person's activity: desktop's
// HappyAgentTeamActivitySettings.tsx, kept simple for the phone.

/// The four numbers over the months: two a row, each its label over its
/// value, in columns of equal width.
///
///     Today        This week
///     12           48
///     Active days  Active this week
///     9 of 13      3 of 5
public struct ActivityStatsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let columns = 2
        public static let columnGap: CGFloat = 12
        public static let rowGap: CGFloat = 14
        public static let labelGap: CGFloat = 2
        public static let labelSize: CGFloat = 13
        public static let valueSize: CGFloat = 20
    }

    public var labels: [CGRect]
    public var values: [CGRect]
    public var height: CGFloat

    public init(width: CGFloat, count: Int, label: CGFloat, value: CGFloat) {
        typealias M = Metrics
        let column = max(0, (width - M.columnGap * CGFloat(M.columns - 1)) / CGFloat(M.columns))
        let row = label + M.labelGap + value
        var labels: [CGRect] = []
        var values: [CGRect] = []
        for index in 0..<max(0, count) {
            let x = CGFloat(index % M.columns) * (column + M.columnGap)
            let y = CGFloat(index / M.columns) * (row + M.rowGap)
            labels.append(CGRect(x: x, y: y, width: column, height: label))
            values.append(CGRect(x: x, y: y + label + M.labelGap, width: column, height: value))
        }
        self.labels = labels
        self.values = values
        let rows = (max(0, count) + M.columns - 1) / M.columns
        height = rows == 0 ? 0 : CGFloat(rows) * row + CGFloat(rows - 1) * M.rowGap
    }
}

/// One month as a calendar: the weekdays from Monday over a row a week,
/// each day a rounded square no wider than `maxCell`, the seven centred.
public struct ActivityMonthLayout: Equatable, Sendable {
    public enum Metrics {
        public static let gap: CGFloat = 4
        public static let maxCell: CGFloat = 40
        public static let weekdayGap: CGFloat = 6
        public static let cellRadius: CGFloat = 6
        public static let weekdaySize: CGFloat = 11
        public static let dateSize: CGFloat = 11
    }

    public var weekdays: [CGRect]
    /// A row a week, seven each.
    public var cells: [[CGRect]]
    public var height: CGFloat

    public init(width: CGFloat, weeks: Int, weekday: CGFloat) {
        typealias M = Metrics
        let side = max(0, min(M.maxCell, ((width - 6 * M.gap) / 7).rounded(.down)))
        let left = ((width - 7 * side - 6 * M.gap) / 2).rounded(.down)
        func x(_ column: Int) -> CGFloat { left + CGFloat(column) * (side + M.gap) }
        weekdays = (0..<7).map { CGRect(x: x($0), y: 0, width: side, height: weekday) }
        let top = weekday + M.weekdayGap
        cells = (0..<max(0, weeks)).map { row in
            (0..<7).map { CGRect(x: x($0), y: top + CGFloat(row) * (side + M.gap), width: side, height: side) }
        }
        height = weeks > 0 ? top + CGFloat(weeks) * side + CGFloat(weeks - 1) * M.gap : top
    }
}
