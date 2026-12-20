import Foundation

/// Widgets as home's rows: the Widgets page among the places, and a row
/// per widget that the new sidebar can place (`widget:<id>`), drawn as the
/// widget's live card wherever it stands, a tile in an icons widget. A
/// widget row is never listed on its own: it shows only where it is pinned
/// or was opened.
public enum WidgetRows {
    /// A widget row's `targetKind`.
    public static let kind = "widget"
    /// The Widgets page's row's `targetKind`.
    public static let placeKind = "widgets"
    /// The glyph both draw.
    public static let glyph = "widgets"

    /// The Widgets page's row among the places.
    public static func place(label: String = AppLocalization.text.native_widgets_title) -> Row {
        Row(id: "direct:widgets", nodeId: "direct:widgets", kind: .space, label: label, mark: .glyph(glyph), targetKind: placeKind)
    }

    /// One widget's row, carrying the widget its card draws.
    public static func row(_ widget: Widget) -> Row {
        let id = Widget.item(widget.id)
        var row = Row(id: id, nodeId: id, kind: .space, label: widget.name, mark: .glyph(glyph), targetKind: kind)
        row.targetId = widget.id
        row.widget = widget
        return row
    }

    /// `rows` with a row for each widget, before the projects so the layout
    /// can place them.
    public static func inserting(_ widgets: [Widget], into rows: [Row]) -> [Row] {
        guard !widgets.isEmpty else { return rows }
        var rows = rows
        let at = rows.firstIndex { $0.id == "direct:projects" } ?? rows.count
        rows.insert(contentsOf: widgets.map(row), at: at)
        return rows
    }
}
