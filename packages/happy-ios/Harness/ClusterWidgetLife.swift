#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import HappyCore
@testable import HappyUI
import UIKit
import WebKit

/// Whether a widget's web page lives on (`-widgetscripts -widgetlife
/// -sidebar`): the flight's page is one with a random ID and a count of its
/// own, and this takes its card out of sight and back on the app's own
/// screens: scrolled away and moved in the sidebar, covered by a
/// conversation, scrolled away there, on the Widgets page. Each step's ID,
/// count, web view and its first frames back go to
/// `Documents/widget-life.log`; `-widgetlifepages <n>` holds that many
/// pages, for their memory.
@MainActor
enum ClusterWidgetLife {
    nonisolated static let served = ProcessInfo.processInfo.arguments.contains("-widgetlife")

    nonisolated static let page = """
    <!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body{background:#0a7f3f;color:#fff;font:600 22px -apple-system;padding:20px}input{font:inherit;width:90%;color:#000}</style>
    <p>ID <span id=a></span><p>Count <span id=b></span><p><input id=i><script>
    window.born = Math.random().toString(36).slice(2, 8); window.ticks = 0; a.textContent = born;
    setInterval(() => { b.textContent = ++ticks }, 100)</script>
    """

    /// Cards enough under the flight to scroll it well away in the sidebar.
    nonisolated static let pads = served ? (0..<10).map { "pad\($0)" } : []

    /// Words enough after the widgets to scroll them well away.
    nonisolated static func filler(at: Double) -> [[String: Any]] {
        (0..<60).map { index in
            let from = at + Double(index) * 1000
            return ["id": "fr\(index)", "status": "completed", "startedAt": from, "endedAt": from + 900, "reason": "completed", "messages": [
                ["id": "f\(index)", "role": "user", "createdAt": from, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": "fr\(index)", "metadata": [:] as [String: Any],
                 "content": [["type": "text", "text": String(repeating: "Line \(index) of what was said after it. ", count: 6)]]] as [String: Any],
            ]]
        }
    }

    /// What was moved in the sidebar, and after what (nil: first).
    nonisolated(unsafe) static var moves: [(item: String, after: String?)] = []
    nonisolated static func moved(_ items: [String]) -> [String] {
        moves.reduce(into: items) { items, move in
            items.removeAll { $0 == move.item }
            items.insert(move.item, at: move.after.flatMap { items.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
        }
    }

    private static let log = URL.documentsDirectory.appending(path: "widget-life.log")
    private static func say(_ line: String) {
        let held = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? Data((held + line + "\n").utf8).write(to: log)
    }

    private static func all<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(type, in: $0) }
    }
    /// The page's own card on screen, and its web view.
    private static func shown(in window: UIWindow) -> (card: WidgetPageView, web: WKWebView)? {
        all(WidgetPageView.self, in: window).filter(\.isOnScreen).lazy.compactMap { card in card.web.map { (card, $0) } }.first { $0.0.isShown }
    }
    private static func read(_ web: WKWebView?) async -> String {
        guard let web, let answer = try? await web.callAsyncJavaScript("return born + ' count ' + ticks + ' field ' + i.value", contentWorld: .page) as? String else { return "none" }
        return answer + " web " + String(UInt(bitPattern: ObjectIdentifier(web).hashValue) % 100_000) + (web.window == nil ? " OUT OF WINDOW" : " in window")
    }

    /// Each of the next frames: whether the page's green is where its card is.
    private static func frames(in window: UIWindow) async -> String {
        var said: [String] = []
        for _ in 0..<12 {
            await withCheckedContinuation { next in DispatchQueue.main.asyncAfter(deadline: .now() + 1 / 60) { next.resume() } }
            let cards = all(WidgetPageView.self, in: window).filter(\.isOnScreen)
            guard let card = cards.first else { said.append("no card"); continue }
            let box = card.convert(card.bounds, to: window).intersection(window.bounds.insetBy(dx: 0, dy: 160))
            guard !box.isEmpty else { said.append("edge"); continue }
            let point = CGPoint(x: box.maxX - 8, y: box.midY)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let image = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { context in
                context.cgContext.translateBy(x: -point.x, y: -point.y)
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
            }
            var pixel = [UInt8](repeating: 0, count: 4)
            CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                .draw(image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            said.append(Int(pixel[1]) > Int(pixel[0]) + 60 ? "page" : "blank\(pixel.prefix(3))")
        }
        return said.joined(separator: ",")
    }

    /// `-widgetlifepages <n>`: that many more pages started and let go of.
    private static func hold(session: Session, window: UIWindow) async {
        let arguments = ProcessInfo.processInfo.arguments
        guard let at = arguments.firstIndex(of: "-widgetlifepages"), arguments.indices.contains(at + 1), let count = Int(arguments[at + 1]),
              let widget = session.home.widgets?.widget("flight"), let digest = widget.digests["media/0"], let holder = window.rootViewController?.view else { return }
        for index in 0..<count {
            let source = WidgetPageSource(widgetId: "flight", index: 0, digest: digest, title: "", style: widget.pageStyle, spot: "held-\(index)")
            let card = WidgetPageView(source, title: NSAttributedString(), pages: { session.widgetPages }, open: { _ in })
            card.frame = CGRect(x: 20, y: 200, width: 350, height: 360)
            holder.addSubview(card)
            for _ in 0..<100 where !card.isShown { await pause(0.1) }
            card.removeFromSuperview()
        }
        await pause(5)
        var alive = 0
        for page in session.widgetPages.running.all { if await read(page.web) != "none" { alive += 1 } }
        say("held \(session.widgetPages.running.all.count) pages, \(alive) running, app \(ProcessLoad.footprint()) MB")
    }

    private static func pause(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }

    /// One place: its page now, `away` for 11 seconds, and `back`.
    private static func leave(_ name: String, in window: UIWindow, away: () async -> Void, back: () async -> Void) async {
        for _ in 0..<50 where shown(in: window) == nil { await pause(0.2) }
        guard let web = shown(in: window)?.web else { return say("\(name): no page") }
        _ = try? await web.callAsyncJavaScript("if (!i.value) i.value = 'typed-' + born", contentWorld: .page)
        say("\(name) before: \(await read(web))")
        await away()
        await pause(1)
        say("\(name) away: on screen \(shown(in: window)?.web === web) cards \(all(WidgetPageView.self, in: window).count) \(await read(web))")
        await pause(10)
        say("\(name) away 11 s: \(await read(web))")
        await back()
        let drawn = await frames(in: window)
        for _ in 0..<50 where shown(in: window) == nil { await pause(0.2) }
        say("\(name) back: \(await read(shown(in: window)?.web)) same \(shown(in: window)?.web === web) frames \(drawn)")
        await pause(2)
    }

    /// Past the card and back at a finger's paces, frame by frame, for a recording.
    private static func fling(from place: CGFloat, to scroll: (CGFloat) -> Void) async {
        say("fling")
        for speed in [40.0, 90, 160] as [CGFloat] {
            await pause(0.5)
            for step in Array(0..<20) + (0..<20).reversed() {
                scroll(place + CGFloat(step) * speed)
                await withCheckedContinuation { next in DispatchQueue.main.asyncAfter(deadline: .now() + 1 / 60) { next.resume() } }
            }
        }
        await pause(0.5)
        say("fling over")
    }

    static func run(home: AgentHomeViewController, session: Session, navigation: UINavigationController, window: UIWindow) async {
        try? Data().write(to: log)
        await pause(3)
        guard let list = all(SidebarList.self, in: window).first(where: { !$0.cardViews.isEmpty }) ?? all(SidebarList.self, in: window).first else { return say("no sidebar") }
        func toCard() {
            guard let prepared = list.prepared, let index = prepared.identities.firstIndex(where: { $0.contains("widget:flight") }), let top = prepared.top(at: index) else { return say("no card in the sidebar") }
            list.setContentOffsetY(top - list.contentInsets.top - 40)
        }
        toCard()
        await leave("sidebar scroll", in: window, away: { list.setContentOffsetY(-list.contentInsets.top); await pause(0.3); list.setContentOffsetY(100_000) }, back: { toCard() })
        toCard()
        await fling(from: list.contentOffsetY) { list.setContentOffsetY($0) }
        func row() -> Int { list.prepared?.identities.firstIndex { $0.contains("widget:flight") } ?? -1 }
        let from = row()
        await leave("sidebar reorder", in: window, away: {
            await session.engine.arrangement.itemMove("widget:flight", widgetId: nil, after: .after("widget:pad9"))
            await pause(3)
            list.setContentOffsetY(-list.contentInsets.top)
        }, back: { toCard() })
        say("the card was row \(from), is row \(row())")
        func chat() -> ChatViewController { ChatViewController(session: session, agentId: ClusterChat.agentId, title: "Chief of Staff", spaceId: nil, intro: nil) }
        await leave("sidebar under a chat", in: window, away: { navigation.pushViewController(chat(), animated: true) }, back: { navigation.popViewController(animated: true) })
        navigation.pushViewController(chat(), animated: false)
        await pause(3)
        func messages() -> AgentChatUltraList? { all(AgentChatUltraList.self, in: window).first }
        func up() async {
            // Up to its start, where the widget was presented.
            for _ in 0..<6 where shown(in: window) == nil { messages()?.scroll(toDistanceFromNewest: 1_000_000); await pause(0.05) }
        }
        await up()
        await leave("chat scroll", in: window, away: { messages()?.scrollToNewest(animated: false) }, back: { messages()?.scroll(toDistanceFromNewest: 1_000_000) })
        await leave("chat closed and opened", in: window, away: { navigation.popViewController(animated: false) }, back: {
            navigation.pushViewController(chat(), animated: false)
            await pause(1)
            await up()
        })
        navigation.popToRootViewController(animated: false)
        navigation.pushViewController(WidgetsViewController(session: session, focus: "flight"), animated: false)
        await pause(1)
        let scroll = all(UIScrollView.self, in: window).first { $0.accessibilityIdentifier == "widgets-list" }
        let place = scroll?.contentOffset ?? .zero
        await leave("widgets page scroll", in: window, away: { scroll?.contentOffset.y = -100 }, back: { scroll?.contentOffset = place })
        scroll?.contentOffset = place
        await fling(from: place.y) { scroll?.contentOffset.y = $0 }
        scroll?.contentOffset = place
        await leave("widgets page left", in: window, away: { navigation.popViewController(animated: false) }, back: { navigation.pushViewController(WidgetsViewController(session: session, focus: "flight"), animated: false) })
        say("pages kept: \(session.widgetPages.running.all.count)")
        await hold(session: session, window: window)
        say("done")
    }
}
#endif
