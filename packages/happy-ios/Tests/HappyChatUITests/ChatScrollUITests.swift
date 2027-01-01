import ObjectiveC
import XCTest

extension XCUIApplication {
    /// What to measure and touch the whole screen by: the app, except on an
    /// open Duo. There the app says it is upright (669 by 951) in a window
    /// that lies on its side (951 by 669), and a touch placed by the app
    /// never arrives where it was meant to; the window's do.
    var screen: XCUIElement {
        liesOnItsSide ? windows.firstMatch : self
    }

    /// Settings as each device opens it: from the drawer, behind ☰, or on an
    /// iPad, which has none, by the button at its sidebar's foot.
    func openSettingsPlace() {
        guard hasDrawer else { return buttons["settings"].firstMatch.tap() }
        buttons["drawer-menu"].firstMatch.tap()
        descendants(matching: .any)["row:space:Settings"].tap()
    }

    /// A place the drawer lists under `name`; on an iPad compose's New Tab
    /// has it, as `option`.
    func openPlace(_ name: String, option: String) {
        let place: XCUIElement
        if hasDrawer {
            buttons["drawer-menu"].firstMatch.tap()
            place = descendants(matching: .any)["drawer-list"].descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
        } else {
            buttons["compose"].firstMatch.tap()
            place = descendants(matching: .any)["new-tab-go-\(option)"].firstMatch
        }
        XCTAssertTrue(place.waitForExistence(timeout: 8), "no way to \(name)")
        place.tap()
    }

    /// Settings' page, not an iPad's button that opens it, which shares its name.
    var settingsPage: XCUIElement {
        descendants(matching: .any).matching(NSPredicate(format: "identifier == 'settings' AND elementType != %d", XCUIElement.ElementType.button.rawValue)).firstMatch
    }

    var hasDrawer: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    var liesOnItsSide: Bool {
        let window = windows.firstMatch
        guard window.exists else { return false }
        let own = frame, shown = window.frame
        return abs(own.width - shown.height) < 1 && abs(own.height - shown.width) < 1 && own.width != own.height
    }

    /// From what home's list opened, back to home: an iPad has it beside
    /// the panel all along, with nothing to go back from.
    func leaveForHome() { if hasDrawer { barButton.tap() } }

    /// The screen beside an open Duo's side bar, which takes the touches
    /// over it; the whole screen everywhere else.
    var clearSides: CGRect {
        let window = screen.frame
        guard liesOnItsSide else { return window }
        // Each is in the middle of the 84 points the bar takes, 48 from the window's side.
        guard let middle = toolbars.buttons.allElementsBoundByIndex.map(\.frame).first(where: { $0.width > 0 && $0.width < 100 })?.midX else { return window }
        return middle > window.midX
            ? CGRect(x: window.minX, y: window.minY, width: middle - 36 - window.minX, height: window.height)
            : CGRect(x: middle + 36, y: window.minY, width: window.maxX - middle - 36, height: window.height)
    }

    /// A place on the screen by its own points.
    func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    }

    /// Scrolls the open chat until the place `dy` under `element`'s top is
    /// clear of the bar and the composer: on a short window (an open Duo's) a
    /// tall message's head may start out above the screen, where no finger is.
    func bringIntoReach(_ element: XCUIElement, dy: CGFloat = 0, line: UInt = #line) {
        let clear = clearSides
        let top = navigationBars.firstMatch.exists ? max(110, navigationBars.firstMatch.frame.maxY + 24) : 110
        let composer = textViews["composer"].firstMatch
        let foot = (composer.exists ? composer.frame.minY : clear.maxY) - 30
        for _ in 0..<20 {
            let y = element.frame.minY + dy
            if y > top, y < foot { return }
            // Never past it: as far as it has to go, up to half the room.
            let room = (foot - top) * 0.5
            let move = y <= top ? min(room, top + 40 - y) : -min(room, y - foot + 40)
            let start = point(clear.maxX - 12, (top + foot) / 2 - move / 2)
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: move)), withVelocity: .slow, thenHoldForDuration: 0.2)
            Thread.sleep(forTimeInterval: 0.6)
        }
        XCTFail("\(element) at \(element.frame) couldn't be scrolled between \(top) and \(foot)", line: line)
    }

    /// A document's, a list's or a quest's conversation beside its content,
    /// where there is room for both (a wide iPad, an open Duo): both are in
    /// reach, and the same icon closes it.
    var chatIsBeside: Bool { descendants(matching: .any)["server-document-sidebar-panel"].firstMatch.exists }

    /// From that conversation to its content: Back where it is a screen of
    /// its own, its icon where it stands beside it.
    func leaveContentChat() {
        if chatIsBeside {
            descendants(matching: .any)["server-document-sidebar"].firstMatch.tap()
            XCTAssertTrue(descendants(matching: .any)["server-document-sidebar-panel"].firstMatch.waitForNonExistence(timeout: 5), "closed by the same icon")
        } else {
            barButton.tap()
        }
    }

    /// What closes a web page opened in the app's browser: on an open Duo its
    /// ✕ has no "Close" of its own.
    var browserClose: XCUIElement {
        buttons.matching(NSPredicate(format: "label == 'Close' OR identifier == 'CancelBarItemButton'")).firstMatch
    }

    /// Back alone, by its name: an open Duo's is at the window's side, where
    /// it has an identifier and no word.
    var backButton: XCUIElement {
        buttons.matching(NSPredicate(format: "identifier == 'BackButton' OR label == 'Back'")).firstMatch
    }

    /// The bar's first button: Back, where something is pushed. An open Duo
    /// keeps its bar's buttons at the window's side, in a toolbar outside
    /// the navigation bar.
    var barButton: XCUIElement {
        let bar = navigationBars.buttons.firstMatch, side = toolbars.buttons
        guard liesOnItsSide else {
            // An iPad's first bar is its sidebar's: Back is the main panel's.
            if UIDevice.current.userInterfaceIdiom == .pad, backButton.exists { return backButton }
            return bar.exists || !side.firstMatch.exists ? bar : side.firstMatch
        }
        // A page that is still coming in has neither yet.
        for _ in 0..<15 {
            let back = side["BackButton"].firstMatch
            // By its place first: XCTest fails, not answers, for one not laid out yet.
            for button in [back, bar] where button.exists && button.frame.minX.isFinite && button.frame.width > 0 && button.isHittable { return button }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return side.firstMatch
    }

    /// The buttons a conversation's bar has beside Back and the name, the
    /// ones an open Duo keeps at the side included.
    func barExtras(bar: XCUIElement, back: XCUIElement) -> [String] {
        let frame = back.frame
        return (bar.buttons.allElementsBoundByIndex + toolbars.buttons.allElementsBoundByIndex)
            .filter { ![back.identifier, "BackButton", "chat-title"].contains($0.identifier) && $0.frame != frame }.map(\.identifier)
    }
}

extension XCUIScreen {
    /// The screen the app is on: an iPhone Duo has two, and the main one,
    /// outside, is black while it is open.
    static var lit: XCUIScreen {
        guard screens.count > 1 else { return main }
        let window = XCUIApplication().windows.firstMatch
        guard window.exists else { return main }
        let size = window.frame.size
        return screens.first { abs($0.screenshot().image.size.width - size.width) < 2 && abs($0.screenshot().image.size.height - size.height) < 2 } ?? main
    }
}

extension XCUIElement {
    /// Waits for it to stand still: a tap while its list still glides from
    /// a swipe only stops the list.
    func waitToSettle() {
        var last = CGRect.null
        for _ in 0..<25 {
            let now = frame
            if now == last { return }
            last = now
            Thread.sleep(forTimeInterval: 0.2)
        }
    }
}

/// XCUITest waits for the app to be idle before and after every action, and
/// gives up only after a minute. The harness's chat never goes idle for it,
/// so each action would wait out the minute. Best effort: the wait is
/// private API, replaced where it is found and left alone where it isn't
/// (the tests are only slower then).
let skipsQuiescence: Bool = {
    guard let process = NSClassFromString("XCUIApplicationProcess") else { return false }
    var replaced = false
    let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
    let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
    for (name, block) in [
        ("waitForQuiescenceIncludingAnimationsIdle:", one as Any),
        ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", two as Any),
    ] {
        guard let method = class_getInstanceMethod(process, NSSelectorFromString(name)) else { continue }
        method_setImplementation(method, imp_implementationWithBlock(block))
        replaced = true
    }
    return replaced
}()

/// The chat list driven by a finger, in `HappyChatHarness`: an interactive
/// keyboard dismiss, and a long press at the edge where an indicator would
/// be. The harness's probe (`ChatScrollProbe`) reports the list and what
/// each finger did.
final class ChatScrollUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        print("ChatScrollUITests skips quiescence: \(skipsQuiescence)")
    }

    private func launch(_ arguments: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        return app
    }

    private func probe(_ app: XCUIApplication) -> [String: Any] {
        let element = app.otherElements["chat-scroll-probe"]
        guard element.exists, let value = element.value as? String,
              let object = try? JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any] else { return [:] }
        return object
    }

    /// The probe once `condition` holds, or the last one read.
    private func probe(_ app: XCUIApplication, timeout: TimeInterval = 15, until condition: ([String: Any]) -> Bool) -> [String: Any] {
        let deadline = Date().addingTimeInterval(timeout)
        var last = probe(app)
        while !condition(last), Date() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
            last = probe(app)
        }
        return last
    }

    private func number(_ value: Any?) -> CGFloat {
        CGFloat((value as? NSNumber)?.doubleValue ?? .nan)
    }

    private func frame(_ value: Any?) -> CGRect? {
        guard let values = value as? [NSNumber], values.count == 4 else { return nil }
        return CGRect(x: values[0].doubleValue, y: values[1].doubleValue, width: values[2].doubleValue, height: values[3].doubleValue)
    }

    private func point(_ app: XCUIApplication, _ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        app.screen.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    }

    private func attach(_ name: String, _ value: Any) {
        let attachment = XCTAttachment(string: "\(value)")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        print("ChatScrollUITests \(name): \(value)")
    }

    private func filled(_ probe: [String: Any]) -> Bool {
        number(probe["rows"]) > 20 && number(probe["maxDistance"]) > number((probe["listSize"] as? [NSNumber])?.last)
    }

    // MARK: Keyboard

    /// The finger starts on the list above the dock and drags slowly to the
    /// bottom of the screen; the keyboard follows it down. While it does,
    /// the conversation moves as far as the finger, not as far as the finger
    /// and the keyboard together.
    func testAnInteractiveDismissKeepsTheConversationUnderTheFinger() throws {
        try interactiveDismissKeepsTheConversationUnderTheFinger(["-fixture", "long", "-keyboard"])
    }

    /// The same in the agents' chat (`-screen agentChat`).
    func testAnInteractiveDismissKeepsTheAgentConversationUnderTheFinger() throws {
        try interactiveDismissKeepsTheConversationUnderTheFinger(["-screen", "agentChat", "-keyboard"])
    }

    private func interactiveDismissKeepsTheConversationUnderTheFinger(_ arguments: [String]) throws {
        let app = launch(arguments)
        var state = probe(app) { self.filled($0) && self.number($0["keyboardTop"]) < self.number(($0["window"] as? [NSNumber])?.last) - 150 }
        XCTAssertEqual(state["renderer"] as? String, "UltraList")
        guard number(state["keyboardTop"]) < number((state["window"] as? [NSNumber])?.last) - 150 else {
            throw XCTSkip("no software keyboard on this simulator (hardware keyboard connected)")
        }
        Thread.sleep(forTimeInterval: 1)
        state = probe(app)
        attach("before", state)
        let window = try XCTUnwrap(state["window"] as? [NSNumber]).map { CGFloat($0.doubleValue) }
        let dockMinY = number(state["dockMinY"])
        let start = point(app, window[0] / 2, dockMinY - 120)
        let end = point(app, window[0] / 2, window[1] - 4)
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: 250, thenHoldForDuration: 0.3)
        state = probe(app, timeout: 3) { (($0["lastTouch"] as? [String: Any])?["index"] as? NSNumber) != nil }
        attach("events", state["events"] ?? [])
        let touch = try XCTUnwrap(state["lastTouch"] as? [String: Any])
        attach("touch", touch)
        let keyboardTravel = number(touch["keyboardTravel"])
        let finger = number(touch["fingerTravelWithKeyboard"])
        let content = number(touch["offsetTravelWithKeyboard"])
        XCTAssertGreaterThan(keyboardTravel, 80, "the keyboard followed the finger")
        XCTAssertGreaterThan(finger, 80)
        // 1 to 1, give or take the frames where the two sample apart.
        XCTAssertEqual(content / finger, 1, accuracy: 0.15, "content \(content) for a finger's \(finger) while the keyboard moved")
    }

    // MARK: Keyboard show, return, dismiss and hide

    /// UltraList moves the keyboard with UltraView's own controller. The
    /// keyboard shows on a tap; a drag a third of the way down, held still
    /// and let go, returns it; a slow drag to the bottom dismisses it with
    /// the conversation under the finger; a quick drag let go partway
    /// dismisses it; a tap on the harness's button puts it away. The dock
    /// sits on the keyboard all the while, and moves frame by frame after
    /// each finger lifts.
    func testUltraListKeyboardShowReturnDismissAndHide() throws {
        try keyboardShowReturnDismissAndHide()
    }

    /// An empty chat has no rows to move: the dock and the placeholder
    /// still ride the keyboard on the list's inset motion.
    func testUltraListEmptyChatKeyboardShowReturnDismissAndHide() throws {
        try keyboardShowReturnDismissAndHide(empty: true)
    }

    /// The agents' chat (`-screen agentChat`) takes its keyboard the same
    /// way, from the same controller, its card standing its gap over the
    /// keyboard.
    func testTheAgentChatKeyboardShowReturnDismissAndHide() throws {
        try keyboardShowReturnDismissAndHide(arguments: ["-screen", "agentChat", "-hideKeyboardButton"])
    }

    /// The phone landscape layout and the iPad's docked layout
    /// keep the list's frame still while its inset rides the keyboard.
    func testUltraListLandscapeKeyboardShowReturnDismissAndHide() throws {
        try keyboardShowReturnDismissAndHide(landscape: true, arguments: [
            "-fixture", "long", "-hideKeyboardButton", "-noKeyboardPredictions",
        ])
    }

    private func keyboardShowReturnDismissAndHide(empty: Bool = false, landscape: Bool = false, arguments: [String]? = nil) throws {
        XCUIDevice.shared.orientation = landscape ? .landscapeLeft : .portrait
        if landscape { addTeardownBlock { XCUIDevice.shared.orientation = .portrait } }
        let app = launch(arguments ?? ["-fixture", empty ? "empty" : "long", "-hideKeyboardButton"])
        let onItsSide = app.liesOnItsSide
        func sideways(_ state: [String: Any]) -> Bool {
            let window = (state["window"] as? [NSNumber])?.map(\.doubleValue) ?? []
            // An open Duo's window lies on its side however it is held.
            return window.count == 2 && ((window[0] > window[1]) == landscape || onItsSide)
        }
        var state = probe(app) { (empty ? $0["renderer"] != nil : self.filled($0)) && sideways($0) }
        XCTAssertTrue(sideways(state), "the window is \(landscape ? "landscape" : "portrait")")
        XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 10), "the composer is there")
        XCTAssertEqual(state["renderer"] as? String, "UltraList")
        let window = try XCTUnwrap(state["window"] as? [NSNumber]).map { CGFloat($0.doubleValue) }
        let height = window[1]
        let foot = height - number((state["safeArea"] as? [NSNumber])?[2])
        // The agents' glass card rests lower than the safe area (`dockRest`).
        let resting = state["dockRest"] == nil ? foot : number(state["dockRest"]) + number(state["dockBelow"])
        // The list's middle, including when it sits beside an iPad sidebar.
        let list = try XCTUnwrap(frame(state["list"]))
        let x = list.midX
        /// Where a drag starts: above the dock, below the navigation bar.
        let safeTop = number((state["safeArea"] as? [NSNumber])?[0])
        func start(_ dockTop: CGFloat) -> CGFloat { max(list.minY + 4, safeTop + 4, dockTop - 110) }
        Thread.sleep(forTimeInterval: 0.5)

        func touches(_ state: [String: Any]) -> Int { ((state["lastTouch"] as? [String: Any])?["index"] as? NSNumber)?.intValue ?? 0 }
        func release(_ state: [String: Any]) -> [String: Any] { (state["lastTouch"] as? [String: Any])?["release"] as? [String: Any] ?? [:] }
        func isUp(_ state: [String: Any]) -> Bool { number(state["keyboardTop"]) < height - 150 }
        /// After a finger lifted: its release sampled, and a moment more.
        func settled(after count: Int) -> [String: Any] {
            _ = probe(app, timeout: 5) { touches($0) > count && !release($0).isEmpty }
            Thread.sleep(forTimeInterval: 0.5)
            return probe(app)
        }
        // The agents' card stands its gap (`dockBelow`) over the keyboard.
        func assertDocked(_ state: [String: Any], _ label: String) {
            XCTAssertEqual(number(state["dockMaxY"]) + number(state["dockBelow"]), min(resting, number(state["keyboardTop"])), accuracy: 1, "\(label): the dock sits on the keyboard")
        }
        func assertDown(_ state: [String: Any], _ label: String) {
            XCTAssertGreaterThanOrEqual(number(state["keyboardTop"]), foot - 1, "\(label): the keyboard is down")
            XCTAssertEqual(number(state["dockMaxY"]) + number(state["dockBelow"]), resting, accuracy: 1, "\(label): the dock is at rest")
        }
        func assertDriver(_ state: [String: Any], _ label: String) {
            XCTAssertEqual(state["keyboard"] as? String, "controller", "\(label): who moves the keyboard")
        }
        func assertAnimated(_ state: [String: Any], _ label: String) {
            let sampled = release(state)
            attach("\(label) release", sampled)
            XCTAssertGreaterThanOrEqual((sampled["dockFramesMoved"] as? NSNumber)?.intValue ?? 0, 3, "\(label): the dock animates, frame by frame")
        }
        /// UltraView's controller owned the finger's keyboard and its
        /// release, and the list's drag never had the system's hidden input.
        func assertDriven(_ state: [String: Any], _ label: String) {
            let touch = state["lastTouch"] as? [String: Any] ?? [:]
            XCTAssertEqual(touch["keyboardDriven"] as? Bool, true, "\(label): the controller tracked the finger")
            XCTAssertEqual(touch["systemInput"] as? Bool, false, "\(label): no system keyboard input under the finger")
            XCTAssertEqual(release(state)["driving"] as? Bool, true, "\(label): the controller played the release")
        }
        func show(_ label: String) throws -> [String: Any] {
            let before = touches(probe(app))
            let field = app.textViews.firstMatch.frame
            point(app, field.midX, field.midY).tap()
            var state = probe(app, timeout: 5) { isUp($0) }
            guard isUp(state) else { throw XCTSkip("no software keyboard (hardware keyboard connected)") }
            state = settled(after: before)
            attach(label, state)
            assertDriver(state, label)
            assertDocked(state, label)
            assertAnimated(state, label)
            return state
        }

        // Show.
        state = try show("show")
        let shownTop = number(state["keyboardTop"])
        var dockTop = number(state["dockMinY"])
        XCTAssertLessThan(start(dockTop), dockTop, "the drag must start on the list above the dock")
        let dock = shownTop - dockTop
        // A third of the way to where the dock's bottom meets the screen's.
        let partial = max(dockTop - 40, shownTop + (height - dock - shownTop) / 3 - dock)

        // Partial drag, held still and let go: the keyboard returns.
        var count = touches(state)
        point(app, x, start(dockTop)).press(forDuration: 0.05, thenDragTo: point(app, x, partial), withVelocity: 300, thenHoldForDuration: 0.4)
        state = settled(after: count)
        attach("return", state)
        var touch = state["lastTouch"] as? [String: Any] ?? [:]
        XCTAssertGreaterThan(number(touch["keyboardTravel"]), 20, "return: the keyboard followed the finger down")
        XCTAssertEqual(number(state["keyboardTop"]), shownTop, accuracy: 2, "return: the keyboard came back")
        assertDocked(state, "return")
        assertDriven(state, "return")
        assertAnimated(state, "return")

        // Slow drag to the bottom: dismissed, the conversation under the finger.
        count = touches(state)
        dockTop = number(state["dockMinY"])
        point(app, x, start(dockTop)).press(forDuration: 0.05, thenDragTo: point(app, x, height - 4), withVelocity: 250, thenHoldForDuration: 0.3)
        state = settled(after: count)
        attach("dismiss", state)
        touch = state["lastTouch"] as? [String: Any] ?? [:]
        let finger = number(touch["fingerTravelWithKeyboard"]), content = number(touch["offsetTravelWithKeyboard"])
        XCTAssertGreaterThan(number(touch["keyboardTravel"]), 80, "dismiss: the keyboard followed the finger")
        XCTAssertGreaterThan(finger, 80)
        if !empty {
            XCTAssertEqual(content / finger, 1, accuracy: 0.15, "dismiss: content \(content) for a finger's \(finger) while the keyboard moved")
        }
        XCTAssertEqual(touch["keyboardDriven"] as? Bool, true, "dismiss: the controller tracked the finger")
        XCTAssertEqual(touch["systemInput"] as? Bool, false, "dismiss: no system keyboard input under the finger")
        assertDown(state, "dismiss")

        // A quick drag let go partway: dismissed by its speed.
        state = try show("show again")
        count = touches(state)
        dockTop = number(state["dockMinY"])
        // At least 100 long: on its side the list shows little above the
        // keyboard's dock.
        let quick = max(partial, start(dockTop) + 100)
        point(app, x, start(dockTop)).press(forDuration: 0.05, thenDragTo: point(app, x, quick), withVelocity: 1500, thenHoldForDuration: 0)
        state = settled(after: count)
        attach("quick dismiss", state)
        assertDown(state, "quick dismiss")
        assertDriven(state, "quick dismiss")
        assertAnimated(state, "quick dismiss")

        // Put away without a gesture.
        state = try show("show a third time")
        count = touches(state)
        let button = app.buttons["harness-end-editing"].frame
        point(app, button.midX, button.midY).tap()
        state = settled(after: count)
        attach("hide", state)
        assertDown(state, "hide")
        XCTAssertEqual(release(state)["driving"] as? Bool, false, "hide: an ordinary hide, nothing driven")
        assertAnimated(state, "hide")
    }

    // MARK: The edge

    /// The list shows no scroll indicator, so there is none to grab. A long
    /// press at the right edge, where UIKit's rested above the dock at the
    /// newest message, then a drag up, pulls the conversation past its
    /// newest message as any drag does, and it springs back. With the
    /// indicator the same press scrubbed back through the history: on the
    /// iOS 26.5 simulator a drag of 259 points took the reader 3,488 points
    /// back.
    func testALongPressAtTheEdgeDragsTheConversationLikeAnyFinger() throws {
        let app = launch(["-fixture", "long"])
        var state = probe(app) { self.filled($0) }
        Thread.sleep(forTimeInterval: 0.5)
        state = probe(app)
        attach("before", state)
        XCTAssertEqual(number(state["visibleMinY"]), 0, accuracy: 1, "at the newest message")
        let list = try XCTUnwrap(frame(state["list"]))
        let dockMinY = number(state["dockMinY"])
        // 4 points in from where UIKit drew its indicator's middle (3 thick,
        // 3 from the side): where a press on it reached the app.
        let x = list.maxX - 8.5
        point(app, x, dockMinY - 24).press(forDuration: 0.8, thenDragTo: point(app, x, dockMinY - 224), withVelocity: 200, thenHoldForDuration: 0.5)
        state = probe(app, timeout: 3) { (($0["lastTouch"] as? [String: Any])?["index"] as? NSNumber) != nil && !(($0["decelerating"] as? Bool) ?? true) }
        Thread.sleep(forTimeInterval: 0.5)
        state = probe(app)
        attach("events", state["events"] ?? [])
        let touch = try XCTUnwrap(state["lastTouch"] as? [String: Any])
        attach("touch", touch)
        attach("after", state)
        let finger = number(touch["fingerTravel"])
        let content = number(touch["offsetTravel"])
        XCTAssertLessThan(finger, -150, "the finger went up")
        XCTAssertEqual(touch["recognizers"] as? [String], ["UltraList.InputPan"], "the list's own pan")
        // Past the newest message the list gives less than the finger, as
        // a pull past any end does, and springs back.
        XCTAssertLessThan(abs(content), abs(finger), "content \(content) for a finger's \(finger)")
        XCTAssertEqual(number(state["visibleMinY"]), 0, accuracy: 1, "back at the newest message")
    }
}
