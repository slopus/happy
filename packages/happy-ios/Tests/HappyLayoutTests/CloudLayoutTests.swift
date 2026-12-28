import XCTest
@testable import HappyLayout

final class CloudLayoutTests: XCTestCase {
    private let phone = CGSize(width: 393, height: 852)
    /// Under the bar: the status bar's 59 and the bar's 44.
    private let barred = LayoutInsets(top: 103, left: 0, bottom: 34, right: 0)

    // MARK: The welcome

    func testFifthActionFitsOnCompactPhoneWithoutMovingTheOtherWelcomes() {
        let size = CGSize(width: 375, height: 667)
        let action = CGSize(width: 280, height: 50)
        let safe = LayoutInsets(top: 20, left: 0, bottom: 0, right: 0)
        let welcome = CloudWelcomeLayout(size: size, safeArea: safe, button: action, google: action, secondary: action,
                                        tertiary: action, slides: slides(), dots: CGSize(width: 150, height: 26), skip: CGSize(width: 220, height: 40))
        XCTAssertEqual(welcome.skip.maxY, size.height - 24)
        XCTAssertEqual(welcome.skip.minY, welcome.tertiary.maxY + 12)
        XCTAssertLessThan(welcome.start.gallery.maxY, welcome.button.minY)
        XCTAssertEqual(welcome.skip.width, welcome.button.width)
    }

    private func slides() -> [StartLayout.Slide] {
        [(1, 2), (1, 3), (1, 2), (1, 3), (1, 2)].map { lines in
            StartLayout.Slide(
                title: Measurable { CGSize(width: $0, height: CGFloat(lines.0) * 34) },
                body: Measurable { CGSize(width: $0, height: CGFloat(lines.1) * 24) }
            )
        }
    }

    /// Sign in with Apple is where the first screen's Start is and
    /// Sign in with GitHub where its second action is: 12 under, 24 above
    /// the bottom inset, both as wide as the wider; the slides are where its
    /// slides are.
    func testTheWelcomesButtonsAreStartAndItsSecondary() {
        let safe = LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)
        let apple = CGSize(width: 220, height: 50), github = CGSize(width: 236, height: 50)
        let start = StartLayout(size: phone, safeArea: safe, button: apple, cloud: github, slides: slides(), dots: CGSize(width: 150, height: 26))
        let welcome = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, secondary: github, slides: slides(), dots: CGSize(width: 150, height: 26))
        XCTAssertEqual(welcome.button, CGRect(x: 56.5, y: 852 - 34 - 24 - 50 - 12 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.secondary, CGRect(x: 56.5, y: 852 - 34 - 24 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.button, start.button)
        XCTAssertEqual(welcome.secondary, start.cloud)
        XCTAssertEqual(welcome.start.gallery, start.gallery)
    }

    /// Continue with email sits 12 under GitHub's, as wide, 24 above the
    /// bottom inset; Apple's and GitHub's rise to make room.
    func testEmailSitsUnderGitHub() {
        let safe = LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)
        let apple = CGSize(width: 220, height: 50), github = CGSize(width: 236, height: 50), email = CGSize(width: 250, height: 50)
        let welcome = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, secondary: github, tertiary: email, slides: slides(), dots: CGSize(width: 150, height: 26))
        XCTAssertEqual(welcome.tertiary, CGRect(x: 56.5, y: 852 - 34 - 24 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.secondary, CGRect(x: 56.5, y: 852 - 34 - 24 - 50 - 12 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.button, CGRect(x: 56.5, y: 852 - 34 - 24 - 50 - 12 - 50 - 12 - 50, width: 280, height: 50))
        let plain = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, secondary: github, slides: slides(), dots: CGSize(width: 150, height: 26))
        XCTAssertEqual(plain.tertiary, .zero)
        XCTAssertLessThan(welcome.start.gallery.minY, plain.start.gallery.minY, "the slides centre again over the taller block")
    }

    /// Continue with Google sits 12 under Apple's in Start's block, which
    /// rises to make room; GitHub's stays where its second action is, and all
    /// three are as wide as the widest.
    func testGooglesButtonSitsUnderApplesAndAllThreeShareAWidth() {
        let safe = LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)
        let apple = CGSize(width: 0, height: 50), github = CGSize(width: 236, height: 50)
        let dots = CGSize(width: 150, height: 26)
        let plain = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, secondary: github, slides: slides(), dots: dots)
        let welcome = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, google: CGSize(width: 252, height: 50), secondary: github,
                                         slides: slides(), dots: dots)
        XCTAssertEqual(welcome.button, CGRect(x: 56.5, y: 852 - 34 - 24 - 50 - 12 - 50 - 12 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.google, CGRect(x: 56.5, y: 852 - 34 - 24 - 50 - 12 - 50, width: 280, height: 50))
        XCTAssertEqual(welcome.secondary, plain.secondary)
        XCTAssertEqual(welcome.start.gallery.minY, plain.start.gallery.minY - 31)
        XCTAssertEqual(plain.google, .zero)

        let wide = CloudWelcomeLayout(size: phone, safeArea: safe, button: apple, google: CGSize(width: 300, height: 50), secondary: github,
                                      slides: slides(), dots: dots)
        XCTAssertEqual([wide.button.width, wide.google.width, wide.secondary.width], [300, 300, 300])
        XCTAssertEqual(wide.button.minX, 46.5)
        XCTAssertEqual(wide.google.minY, welcome.google.minY)
    }

    /// The welcome over the first screen, as Steve flips between them: its
    /// last button where Scan QR code is, all as wide as Start and Scan QR
    /// code, and the slides' top where the first screen's is while they fit
    /// (on a short phone they rise only as far as they must).
    func testTheWelcomeLinesUpWithTheFirstScreen() {
        let safe = LayoutInsets(top: 62, left: 0, bottom: 34, right: 0)
        let large = CGSize(width: 430, height: 932)
        let button = CGSize(width: 220, height: 50), dots = CGSize(width: 150, height: 26)
        let first = StartLayout(size: large, safeArea: safe, button: button, cloud: button, separator: CGSize(width: 14, height: 20),
                                slides: slides(), dots: dots, toggle: 36)
        let welcome = CloudWelcomeLayout(size: large, safeArea: safe, button: button, google: button, secondary: button, tertiary: button,
                                         slides: slides(), dots: dots, place: first.place)
        XCTAssertEqual(welcome.tertiary, first.cloud, "email where Scan QR code is")
        XCTAssertEqual(welcome.tertiary.maxY, 932 - 34 - 24)
        XCTAssertEqual(welcome.button.width, first.button.width)
        XCTAssertEqual(welcome.button.minX, first.button.minX)
        XCTAssertEqual(welcome.start.gallery.minY, first.gallery.minY, "the slides where the first screen's are")
        XCTAssertLessThanOrEqual(welcome.start.gallery.maxY + StartLayout.Metrics.galleryMargin, welcome.button.minY)

        let small = CGSize(width: 375, height: 667), smallSafe = LayoutInsets(top: 20, left: 0, bottom: 0, right: 0)
        let smallFirst = StartLayout(size: small, safeArea: smallSafe, button: button, cloud: button, separator: CGSize(width: 14, height: 20),
                                     slides: slides(), dots: dots, toggle: 36)
        // `login-first`: the "or" in, all of it still fits an iPhone SE.
        let se = CGSize(width: 375, height: 667), seSafe = LayoutInsets(top: 20, left: 0, bottom: 0, right: 0)
        let login = CloudWelcomeLayout(size: se, safeArea: seSafe, button: button, google: button, secondary: button, tertiary: button,
                                       slides: slides(), dots: CGSize(width: 150, height: 26), skip: button, separator: CGSize(width: 16, height: 21))
        XCTAssertEqual(login.start.contentHeight, 647)
        XCTAssertEqual(login.skip.maxY, 667 - 24)
        XCTAssertEqual(login.skip.minY - login.separator.maxY, 12)
        XCTAssertEqual(login.separator.minY - login.tertiary.maxY, 12)
        XCTAssertGreaterThanOrEqual(login.start.gallery.minY, 20)
        XCTAssertLessThanOrEqual(login.start.gallery.maxY, login.button.minY)
        let squeezed = CloudWelcomeLayout(size: small, safeArea: smallSafe, button: button, google: button, secondary: button, tertiary: button,
                                          slides: slides(), dots: dots, place: smallFirst.place)
        XCTAssertLessThan(squeezed.start.gallery.minY, smallFirst.gallery.minY, "too tall to line up: they rise")
        XCTAssertGreaterThanOrEqual(squeezed.start.gallery.minY, 20 + StartLayout.Metrics.controlsPadding + StartLayout.Metrics.control - 0.5, "never over the top row")
    }

    /// Every onboarding screen takes the place `login-first`, whose
    /// buttons are the tallest, has room for: the art's square and the
    /// title are the same on each, their buttons where they were, and
    /// none scrolls for it.
    func testEveryScreenPutsItsSlidesWhereLoginFirstsAre() {
        let button = CGSize(width: 220, height: 50), dots = CGSize(width: 150, height: 26), or = CGSize(width: 14, height: 21)
        for (size, safe) in [(CGSize(width: 430, height: 932), LayoutInsets(top: 62, left: 0, bottom: 34, right: 0)),
                             (phone, LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)),
                             (CGSize(width: 375, height: 812), LayoutInsets(top: 50, left: 0, bottom: 34, right: 0)),
                             (CGSize(width: 375, height: 667), LayoutInsets(top: 20, left: 0, bottom: 0, right: 0))] {
            func toggle(_ place: StartLayout.Place?) -> StartLayout {
                StartLayout(size: size, safeArea: safe, button: button, cloud: button, separator: or, slides: slides(), dots: dots, toggle: 36, place: place)
            }
            func welcome(_ place: StartLayout.Place, skip: CGSize = .zero, separator: CGSize = .zero) -> CloudWelcomeLayout {
                CloudWelcomeLayout(size: size, safeArea: safe, button: button, google: button, secondary: button, tertiary: button, slides: slides(),
                                   dots: dots, place: place, skip: skip, separator: separator)
            }
            let centred = toggle(nil)
            let login = welcome(centred.place, skip: button, separator: or)
            let place = login.start.place
            XCTAssertEqual(welcome(place, skip: button, separator: or), login, "login-first at its own place is itself, \(size)")
            XCTAssertEqual(toggle(place).button, centred.button, "the buttons don't move, \(size)")
            let intro = StartLayout(size: size, safeArea: safe, button: button, cloud: button, separator: or, slides: slides(), dots: dots, place: place)
            for other in [toggle(place), intro, welcome(place, skip: button).start, welcome(place).start] {
                XCTAssertEqual(InstallDesktopLayout.hero(other).art, InstallDesktopLayout.hero(login.start).art, "\(size)")
                XCTAssertEqual(InstallDesktopLayout.hero(other).title, InstallDesktopLayout.hero(login.start).title, "\(size)")
                XCTAssertEqual(other.contentHeight, size.height - safe.top - safe.bottom, "\(size)")
            }
        }
    }

    // MARK: The Connect choice

    // MARK: A step

    /// Sign in: the scene, the title and its line centred over Apple's and
    /// GitHub's buttons, which sit 16 above the bottom inset, 12 apart.
    func testAStepIsCentredOverItsActions() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, art: 96, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                                      content: .fixed(width: 0, height: 0), actions: [.init(height: 50), .init(height: 50, gap: 12)])
        XCTAssertEqual(layout.art, CGRect(x: 148.5, y: 282.5, width: 96, height: 96))
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 426.5, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 472.5, width: 345, height: 48))
        XCTAssertEqual(layout.content.height, 0)
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 690, width: 345, height: 50), CGRect(x: 24, y: 752, width: 345, height: 50)])
        XCTAssertEqual(layout.actions[1].maxY, 852 - 34 - 16)
        XCTAssertEqual(layout.contentHeight, 852)
        XCTAssertEqual(layout.keyboardInset, 0)
    }

    /// Typing a name: the action rides the keyboard, 16 over it, and what
    /// is above, taller than the reference step, rises only as far as it
    /// must to sit 24 over it.
    func testTheActionRidesTheKeyboardAndTheRestCentresOverIt() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, keyboardTop: 516, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24),
                                      content: .fixed(width: 345, height: 90), actions: [.init(height: 50)])
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 195.5, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 241.5, width: 345, height: 24))
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 297.5, width: 345, height: 90))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 450, width: 345, height: 50)])
        XCTAssertEqual(layout.keyboardInset, 852 - 516 - 34)
        XCTAssertEqual(layout.keyboardOffset, 0, "it fits: nothing scrolls")
        XCTAssertEqual(layout.contentHeight + layout.keyboardInset, 852, "and a finger can't scroll it")
    }

    /// Placed by its steady measure, a step moves nothing above what comes
    /// and goes: a status line longer than its room, a list where the
    /// spinner was, a failure in the body's place all grow down from where
    /// the block is; the action stays where it was, or past the room left
    /// over the keyboard rides down, and the screen scrolls it back.
    func testWhatComesAndGoesGrowsDownAndMovesNothingAbove() {
        func step(body: CGFloat, content: CGFloat) -> CloudStageLayout {
            CloudStageLayout(size: phone, safeArea: barred, keyboardTop: 516, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: body),
                             content: .fixed(width: 345, height: content), steadyBody: .fixed(width: 300, height: 24),
                             steadyContent: .fixed(width: 345, height: 130), actions: [.init(height: 50)])
        }
        let steady = step(body: 24, content: 130)
        for grown in [step(body: 24, content: 154), step(body: 48, content: 130), step(body: 24, content: 100)] {
            XCTAssertEqual(grown.title, steady.title)
            XCTAssertEqual(grown.body.minY, steady.body.minY)
            XCTAssertEqual(grown.actions[0].maxY - grown.keyboardOffset, 516 - 16)
        }
        XCTAssertEqual(step(body: 24, content: 100).actions, steady.actions)
        XCTAssertEqual(step(body: 24, content: 154).content.minY, steady.content.minY)
    }

    /// Too tall for the room over the keyboard: it starts at its top margin,
    /// the action follows it, and the keyboard's inset lets it scroll there.
    func testTooTallOverTheKeyboardItScrolls() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, keyboardTop: 516, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24),
                                      content: .fixed(width: 345, height: 400), actions: [.init(height: 50)])
        XCTAssertEqual(layout.title.minY, 103 + 24)
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 229, width: 345, height: 400))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 653, width: 345, height: 50)])
        XCTAssertEqual(layout.contentHeight + layout.keyboardInset - 852, layout.keyboardOffset, "it scrolls as far as the action, no further")
        XCTAssertEqual(layout.actions[0].maxY - layout.keyboardOffset, 516 - 16)
    }

    func testQuickTypeChangesTheViewportButNotTheForm() {
        let baseTop: CGFloat = 520
        for height: CGFloat in [667, 852] {
            func form(reported: CGFloat) -> CloudStageLayout {
                let actual = reported - (852 - height)
                let anchor = CloudStageLayout.keyboardAnchor(current: baseTop - (852 - height), reported: actual)
                return CloudStageLayout(size: CGSize(width: 393, height: height), safeArea: barred,
                                       keyboardTop: anchor.map { $0 - CloudStageLayout.Metrics.keyboardAccessoryRoom }, keyboardViewportTop: actual,
                                       art: 128, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24),
                                       content: .fixed(width: 345, height: 58), titleLine: 34, bodyLine: 24, actions: [.init(height: 50)])
            }
            let plain = form(reported: baseTop)
            let quickType = form(reported: baseTop - 42)
            XCTAssertEqual(quickType.keyboardInset, plain.keyboardInset + 42)
            XCTAssertEqual(quickType.title, plain.title)
            XCTAssertEqual(quickType.art, plain.art)
            XCTAssertEqual(quickType.content, plain.content)
            XCTAssertEqual(quickType.actions, plain.actions)
            XCTAssertLessThanOrEqual(quickType.actions[0].maxY, quickType.contentHeight + quickType.keyboardInset - 16)
            XCTAssertEqual(quickType.keyboardOffset, plain.keyboardOffset)
            XCTAssertTrue(quickType.artShown)
            XCTAssertLessThanOrEqual(quickType.actions[0].maxY - quickType.keyboardOffset, baseTop - 42 - (852 - height) - 16, "clear of the bar")
            XCTAssertLessThanOrEqual(quickType.keyboardOffset, quickType.contentHeight + quickType.keyboardInset - height, "it can scroll there")
        }
        XCTAssertNil(CloudStageLayout.keyboardAnchor(current: baseTop, reported: nil))
        XCTAssertEqual(CloudStageLayout.keyboardAnchor(current: baseTop, reported: 380), 380)
    }

    func testCompactServerHeaderLeavesRoomForRows() {
        let layout = CloudStageLayout(size: phone, safeArea: barred,
                                      title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                                      content: .fixed(width: 345, height: 840), pinsActions: true, header: .compact, actions: [.init(height: 50)])
        XCTAssertEqual(layout.art, .zero)
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 111, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 151, width: 345, height: 48))
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 211, width: 345, height: 840))
        XCTAssertGreaterThan(layout.actions[0].minY - layout.content.minY, 500)
    }

    /// A tablet: the column keeps to 440, and a step with no action is
    /// centred in the whole room, none kept for one (Steve, 2026-12-15).
    func testATabletCentresTheColumn() {
        let layout = CloudStageLayout(size: CGSize(width: 1024, height: 1366), safeArea: LayoutInsets(top: 74, left: 0, bottom: 20, right: 0), art: 96,
                                      title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24), content: .fixed(width: 440, height: 164), actions: [])
        XCTAssertEqual(CloudStageLayout.column(size: CGSize(width: 1024, height: 1366), safeArea: .zero), 440)
        XCTAssertEqual(layout.art, CGRect(x: 464, y: 569, width: 96, height: 96))
        XCTAssertEqual(layout.title, CGRect(x: 292, y: 713, width: 440, height: 34))
        XCTAssertEqual(layout.content, CGRect(x: 292, y: 815, width: 440, height: 164))
        XCTAssertEqual(layout.actions, [])
        XCTAssertEqual(layout.contentHeight, 1366)
    }

    /// Your servers with five servers: the title is where every step's is,
    /// and only the list scrolls, from under the line, while Continue stays
    /// where every step's action rests; scrolled to its end, the list stops
    /// 24 over it.
    func testALongListScrollsUnderItsPinnedAction() {
        func servers(_ content: CGFloat, keyboardTop: CGFloat? = nil) -> CloudStageLayout {
            CloudStageLayout(size: phone, safeArea: barred, keyboardTop: keyboardTop, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                             content: .fixed(width: 345, height: content), steadyContent: .fixed(width: 345, height: 174),
                             pinsActions: true, actions: [.init(height: 50)])
        }
        let long = servers(616)
        XCTAssertEqual(long.title, CGRect(x: 24, y: 346.5, width: 345, height: 34))
        XCTAssertEqual(long.body, CGRect(x: 24, y: 392.5, width: 345, height: 48))
        XCTAssertEqual(long.listTop, long.body.maxY)
        XCTAssertEqual(long.content, CGRect(x: 24, y: 472.5, width: 345, height: 616))
        XCTAssertEqual(long.actions, [CGRect(x: 24, y: 752, width: 345, height: 50)])
        XCTAssertEqual(long.actions[0].maxY, 852 - 34 - 16, "inside the safe area, where every step's rests")
        XCTAssertEqual(long.pinnedInset, 34 + 16 + 50 + 24)
        XCTAssertEqual(long.contentHeight, 472.5 + 616 + 124)
        XCTAssertEqual(long.content.maxY - (long.contentHeight - 852) + 24, long.actions[0].minY, "scrolled to its end, 24 over Continue")
        XCTAssertEqual(long.keyboardOffset, 0)
        // However long the list, nothing else moves.
        for list in [servers(174), servers(300), servers(1200)] {
            XCTAssertEqual(list.title, long.title)
            XCTAssertEqual(list.actions, long.actions)
            XCTAssertEqual(list.content.minY, long.content.minY)
        }
        XCTAssertEqual(servers(200).contentHeight, 852, "a short one doesn't scroll")
        // Over a keyboard the action rides it and the keyboard's inset adds the rest.
        let typing = servers(616, keyboardTop: 516)
        XCTAssertEqual(typing.actions, [CGRect(x: 24, y: 450, width: 345, height: 50)])
        let end = typing.contentHeight + typing.keyboardInset - 852
        XCTAssertEqual(typing.content.maxY - end + 24, typing.actions[0].minY, "scrolled to its end, 24 over Continue")
    }

    /// An onboarding step raises its header: the scene 8 under the bar, the
    /// title and line at their gaps, and the list 24 under the line,
    /// scrolling between it and the pinned actions, whatever its length.
    func testARaisedStepsHeaderSitsUnderTheBar() {
        func step(_ content: CGFloat) -> CloudStageLayout {
            CloudStageLayout(size: phone, safeArea: barred, art: 128, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                             content: .fixed(width: 345, height: content), bodyLine: 24, pinsActions: true, header: .raised,
                             actions: [.init(height: 50), .init(height: 44, gap: 4)])
        }
        let layout = step(400)
        XCTAssertEqual(layout.art, CGRect(x: 132.5, y: 111, width: 128, height: 128))
        XCTAssertTrue(layout.artShown)
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 271, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 317, width: 345, height: 48))
        XCTAssertEqual(layout.listTop, 365)
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 389, width: 345, height: 400))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 704, width: 345, height: 50), CGRect(x: 24, y: 758, width: 345, height: 44)])
        XCTAssertEqual(layout.pinnedInset, 34 + 16 + 98 + 24)
        XCTAssertEqual(layout.contentHeight, 389 + 400 + 172)
        XCTAssertFalse(layout.headerScrolls)
        for list in [step(100), step(1200)] {
            XCTAssertEqual(list.title, layout.title)
            XCTAssertEqual(list.content.minY, layout.content.minY)
            XCTAssertEqual(list.actions, layout.actions)
        }
    }

    /// Invite your team with the keyboard up (QuickType's room kept over
    /// it): a field that fits doesn't scroll at all, and a long list of
    /// invites scrolls just far enough for its end to show over the actions.
    func testARaisedListOverTheKeyboardScrollsOnlyWhatItCovers() {
        func step(_ content: CGFloat) -> CloudStageLayout {
            CloudStageLayout(size: phone, safeArea: barred, keyboardTop: 516 - 48, keyboardViewportTop: 516, title: .fixed(width: 300, height: 34),
                             body: .fixed(width: 300, height: 48), content: .fixed(width: 345, height: content), steadyContent: .fixed(width: 345, height: 58),
                             bodyLine: 24, pinsActions: true, header: .raised,
                             actions: [.init(height: 50), .init(height: 50)])
        }
        let field = step(58)
        XCTAssertEqual(field.content, CGRect(x: 24, y: 229, width: 345, height: 58))
        XCTAssertEqual(field.actions, [CGRect(x: 24, y: 340, width: 345, height: 50), CGRect(x: 24, y: 402, width: 345, height: 50)])
        XCTAssertEqual(field.keyboardInset, 852 - 516 - 34)
        XCTAssertEqual(field.contentHeight + field.keyboardInset, 852, "nothing to scroll")
        let long = step(600)
        XCTAssertEqual(long.contentHeight + long.keyboardInset - 852, 829 + 24 - 340, "the list's end 24 over the actions")
        XCTAssertEqual(field.keyboardOffset, 0, "the field already shows over the actions")
    }

    /// On an iPhone SE the field would sit behind the actions over the
    /// keyboard: the step scrolls once, its header under the bar, so the
    /// field rests clear of their fade; a list of invites under it doesn't
    /// change where.
    func testOnASmallPhoneTheInviteFieldScrollsOverThePinnedActions() {
        let se = CGSize(width: 375, height: 667), safe = LayoutInsets(top: 64, left: 0, bottom: 0, right: 0)
        func step(_ content: CGFloat) -> CloudStageLayout {
            CloudStageLayout(size: se, safeArea: safe, keyboardTop: 667 - 260 - 48, keyboardViewportTop: 667 - 260, title: .fixed(width: 300, height: 34),
                             body: .fixed(width: 300, height: 48), content: .fixed(width: 327, height: content), steadyContent: .fixed(width: 327, height: 58),
                             bodyLine: 24, pinsActions: true, header: .raised, actions: [.init(height: 50), .init(height: 50)])
        }
        let field = step(58)
        XCTAssertTrue(field.headerScrolls)
        XCTAssertEqual(field.content.minY, 64 + 8 + 34 + 12 + 48 + 24)
        XCTAssertEqual(field.actions[0].minY, 667 - 260 - 48 - 16 - 112)
        XCTAssertEqual(field.keyboardOffset, field.content.maxY + 44 - field.actions[0].minY)
        XCTAssertLessThanOrEqual(field.keyboardOffset, field.contentHeight + field.keyboardInset - 667, "within its scroll")
        XCTAssertEqual(step(400).keyboardOffset, field.keyboardOffset)
    }

    /// At a very large text size a raised list keeps too little room under
    /// its header: the header scrolls with it, fading out under the bar.
    func testAtVeryLargeTextARaisedHeaderScrollsWithItsList() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, art: 128, title: .fixed(width: 300, height: 120), body: .fixed(width: 300, height: 150),
                                      content: .fixed(width: 345, height: 600), bodyLine: 30, pinsActions: true, header: .raised, actions: [.init(height: 70)])
        XCTAssertTrue(layout.headerScrolls)
        XCTAssertEqual(layout.listTop, 103)
        XCTAssertEqual(layout.art.minY, 111)
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 732, width: 345, height: 70)])
    }

    /// A raised step without a list (a notice): its status line 24 under
    /// the line, its action where every step's rests.
    func testARaisedStepWithoutAListKeepsItsActionAtTheBottom() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, art: 128, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                                      content: .fixed(width: 345, height: 48), bodyLine: 24, header: .raised, actions: [.init(height: 50)])
        XCTAssertEqual(layout.art.minY, 103 + 8)
        XCTAssertEqual(layout.title.minY, 271)
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 389, width: 345, height: 48))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 752, width: 345, height: 50)])
        XCTAssertEqual(layout.listTop, 0)
        XCTAssertEqual(layout.contentHeight, 852)
    }

    /// A phone on its side: the column stays inside the safe area.
    func testTheColumnKeepsInsideTheSafeArea() {
        let layout = CloudStageLayout(size: CGSize(width: 852, height: 393), safeArea: LayoutInsets(top: 32, left: 59, bottom: 21, right: 59),
                                      title: .fixed(width: 300, height: 34), body: .fixed(width: 0, height: 0), content: .fixed(width: 0, height: 0),
                                      actions: [.init(height: 50)])
        XCTAssertEqual(layout.title.minX, 59 + (734 - 440) / 2)
        XCTAssertEqual(layout.title.width, 440)
        XCTAssertEqual(layout.body.height, 0)
        XCTAssertEqual(layout.actions[0].maxY, 393 - 21 - 16)
    }

    // MARK: The column and a server's row

    /// Rows fill the column; the links are their own width, centred; a part
    /// with nothing in it takes no room and no gap.
    func testTheColumnStacksAndSkipsWhatIsEmpty() {
        let (frames, height) = CloudColumnLayout.stack([
            .init(height: 76),
            .init(height: 76, gap: 12),
            .init(height: 0, gap: 12),
            .init(size: CGSize(width: 180, height: 44), gap: 8, centred: true),
            .init(size: CGSize(width: 160, height: 44), gap: 0, centred: true),
        ], width: 345)
        XCTAssertEqual(frames, [
            CGRect(x: 0, y: 0, width: 345, height: 76),
            CGRect(x: 0, y: 88, width: 345, height: 76),
            CGRect(x: 0, y: 164, width: 345, height: 0),
            CGRect(x: 82.5, y: 172, width: 180, height: 44),
            CGRect(x: 92.5, y: 216, width: 160, height: 44),
        ])
        XCTAssertEqual(height, 260)
        XCTAssertEqual(CloudColumnLayout.stack([.init(height: 0), .init(height: 20, gap: 12)], width: 100).height, 20)
    }

    /// The picture at the left, Join at the right (desktop's 104 at least),
    /// the name over `@name` between, all centred down the row.
    func testAServersRow() {
        let row = CloudServerRowLayout(width: 345, button: CGSize(width: 80, height: 32))
        XCTAssertEqual(row.picture, CGRect(x: 14, y: 14, width: 48, height: 48))
        XCTAssertEqual(row.button, CGRect(x: 227, y: 22, width: 104, height: 32))
        XCTAssertEqual(row.title, CGRect(x: 74, y: 17, width: 141, height: 22))
        XCTAssertEqual(row.subtitle, CGRect(x: 74, y: 39, width: 141, height: 20))
        let wide = CloudServerRowLayout(width: 345, button: CGSize(width: 120, height: 32))
        XCTAssertEqual(wide.button.width, 120)
        // No subtitle (an invite sent): the name alone, centred.
        let alone = CloudServerRowLayout(width: 345, button: CGSize(width: 80, height: 32), usedLines: 0)
        XCTAssertEqual(alone.title, CGRect(x: 74, y: 27, width: 141, height: 22))
        XCTAssertEqual(alone.subtitle.height, 0)
    }

    /// Onboarding's lists: a two-line subtitle grows the row by a line,
    /// everything still centred, and the button keeps its own width.
    func testARowWithTwoSubtitleLinesAndItsOwnButton() {
        XCTAssertEqual(CloudServerRowLayout.height(subtitleLines: 2), 96)
        let row = CloudServerRowLayout(width: 345, button: CGSize(width: 70, height: 32), minButton: 0, subtitleLines: 2)
        XCTAssertEqual(row.picture, CGRect(x: 14, y: 24, width: 48, height: 48))
        XCTAssertEqual(row.button, CGRect(x: 261, y: 32, width: 70, height: 32))
        XCTAssertEqual(row.title, CGRect(x: 74, y: 17, width: 175, height: 22))
        XCTAssertEqual(row.subtitle, CGRect(x: 74, y: 39, width: 175, height: 40))
    }

    /// At every text size a step's or a Start slide's title is at least
    /// as large as its lines, which grow no further than 1.25, to whole 30 pt lines.
    func testAStepsTitleIsNeverSmallerThanItsLines() {
        for category in TextSizeCategory.allCases {
            let scale = TextScale(category)
            for body in [TextStyles.cloudStageBody, TextStyles.startSlideBody] {
                XCTAssertGreaterThanOrEqual(TextStyles.startSlideTitle.scaled(scale).size, body.scaled(scale).size, "\(category)")
            }
        }
        XCTAssertEqual(TextStyles.cloudStageBody.scaled(.standard), TextStyles.cloudStageBody, "as designed at the default size")
        let largest = TextStyles.cloudStageBody.scaled(TextScale(.accessibilityExtraExtraExtraLarge))
        XCTAssertEqual(largest.size, 17 * 1.25, accuracy: 0.001)
        XCTAssertEqual(largest.lineHeight, 30)
    }

    /// Bigger text grows the row by what its lines grow; the padding and
    /// the picture stay, and the words stay centred down it.
    func testARowGrowsWithTheTextSize() {
        XCTAssertEqual(CloudServerRowLayout.height(subtitleLines: 2, titleHeight: 30, subtitleHeight: 28), 96 + 8 + 2 * 8)
        let row = CloudServerRowLayout(width: 345, button: CGSize(width: 70, height: 32), minButton: 0, subtitleLines: 2, titleHeight: 30, subtitleHeight: 28)
        XCTAssertEqual(row.title, CGRect(x: 74, y: 17, width: 175, height: 30))
        XCTAssertEqual(row.subtitle, CGRect(x: 74, y: 47, width: 175, height: 56))
        XCTAssertEqual(row.picture, CGRect(x: 14, y: 36, width: 48, height: 48))
        XCTAssertEqual(CloudServerRowLayout.height(subtitleLines: 1, titleHeight: 20, subtitleHeight: 18), 76, "smaller text keeps the designed row")
    }

    // MARK: Create your profile

    /// The picture's caption: "Add photo" as measured, with room for a thumb.
    private let caption = CloudProfileLayout.caption(textWidth: 85.3)
    /// The name's field and the line under it.
    private let profileContent = Measurable.fixed(width: 345, height: 58)

    /// The picture, 96 and round, Add photo 8 under it, in the art's slot,
    /// then the title, its line, the field and Continue.
    func testAProfileOnAPhone() {
        XCTAssertEqual(caption, CGSize(width: 110, height: 32))
        let layout = CloudStageLayout(size: phone, safeArea: barred, art: CloudProfileLayout.Metrics.avatar, caption: caption,
                                      title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48), content: profileContent, actions: [.init(height: 50)])
        XCTAssertEqual(layout.art, CGRect(x: 148.5, y: 266.5, width: 96, height: 96))
        XCTAssertEqual(layout.caption, CGRect(x: 141.5, y: 370.5, width: 110, height: 32))
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 426.5, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 472.5, width: 345, height: 48))
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 552.5, width: 345, height: 58))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 752, width: 345, height: 50)])
        XCTAssertEqual(layout.keyboardOffset, 0)
        XCTAssertEqual(CloudProfileLayout.badge(avatar: layout.art), CGRect(x: 214, y: 332, width: 32, height: 32))
    }

    /// The keyboard up, as it is when the screen shows, with no room for
    /// the picture over the rest: it stays, over the title as ever, and the
    /// screen scrolls so Continue rests 16 over the keyboard, the picture
    /// and the title going up together.
    func testAProfileOverTheKeyboard() {
        let layout = CloudStageLayout(size: phone, safeArea: barred, keyboardTop: 516, art: CloudProfileLayout.Metrics.avatar, caption: caption,
                                      title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48), content: profileContent, actions: [.init(height: 50)])
        XCTAssertTrue(layout.artShown)
        XCTAssertEqual(layout.art, CGRect(x: 148.5, y: 127, width: 96, height: 96))
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 127 + 136 + 24, width: 345, height: 34))
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 413, width: 345, height: 58))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 495, width: 345, height: 50)])
        XCTAssertEqual(layout.keyboardInset, 302)
        XCTAssertEqual(layout.keyboardOffset, 45)
        XCTAssertEqual(layout.contentHeight, 852 - 302 + 45)
        XCTAssertEqual(layout.actions[0].maxY - layout.keyboardOffset, 516 - 16)
    }

    /// The art never comes or goes with the keyboard: wherever it rests,
    /// or a finger drags it, the art keeps its place over the title, so
    /// putting the keyboard away moves the whole block down in one piece.
    func testTheArtStaysOverTheTitleWhereverTheKeyboardIs() {
        let down = CloudStageLayout(size: phone, safeArea: barred, art: CloudProfileLayout.Metrics.avatar, caption: caption,
                                    title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48), content: profileContent, actions: [.init(height: 50)])
        for keyboardTop: CGFloat in [400, 516, 600, 700, 780] {
            let layout = CloudStageLayout(size: phone, safeArea: barred, keyboardTop: keyboardTop, art: CloudProfileLayout.Metrics.avatar, caption: caption,
                                          title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48), content: profileContent,
                                          actions: [.init(height: 50)])
            XCTAssertTrue(layout.artShown, "keyboard at \(keyboardTop)")
            XCTAssertEqual(layout.title.minY - layout.art.minY, down.title.minY - down.art.minY, "keyboard at \(keyboardTop)")
            XCTAssertEqual(layout.caption.minY - layout.art.minY, down.caption.minY - down.art.minY, "keyboard at \(keyboardTop)")
            XCTAssertEqual(layout.actions[0].maxY - layout.keyboardOffset, min(keyboardTop, 852 - 34) - 16, "keyboard at \(keyboardTop)")
        }
    }

    /// A tablet: the same column, 440 wide, in the middle.
    func testAProfileOnATablet() {
        let layout = CloudStageLayout(size: CGSize(width: 1024, height: 1366), safeArea: LayoutInsets(top: 74, left: 0, bottom: 20, right: 0),
                                      art: CloudProfileLayout.Metrics.avatar, caption: caption, title: .fixed(width: 300, height: 34),
                                      body: .fixed(width: 300, height: 48), content: .fixed(width: 440, height: 94), actions: [.init(height: 50)])
        XCTAssertEqual(layout.art, CGRect(x: 464, y: 516, width: 96, height: 96))
        XCTAssertEqual(layout.caption, CGRect(x: 457, y: 620, width: 110, height: 32))
        XCTAssertEqual(layout.title, CGRect(x: 292, y: 676, width: 440, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 292, y: 722, width: 440, height: 48))
        XCTAssertEqual(layout.content, CGRect(x: 292, y: 802, width: 440, height: 94))
        XCTAssertEqual(layout.actions, [CGRect(x: 292, y: 1280, width: 440, height: 50)])
        XCTAssertEqual(CloudProfileLayout.badge(avatar: layout.art), CGRect(x: 530, y: 582, width: 32, height: 32))
    }

    /// A tablet with its keyboard up: Continue rides it and the rest rises
    /// with it; nothing scrolls.
    func testAProfileOverATabletsKeyboard() {
        let layout = CloudStageLayout(size: CGSize(width: 1024, height: 1366), safeArea: LayoutInsets(top: 74, left: 0, bottom: 20, right: 0), keyboardTop: 980,
                                      art: CloudProfileLayout.Metrics.avatar, caption: caption, title: .fixed(width: 300, height: 34),
                                      body: .fixed(width: 300, height: 48), content: .fixed(width: 440, height: 94), actions: [.init(height: 50)])
        XCTAssertEqual(layout.art, CGRect(x: 464, y: 333, width: 96, height: 96))
        XCTAssertEqual(layout.caption, CGRect(x: 457, y: 437, width: 110, height: 32))
        XCTAssertEqual(layout.title, CGRect(x: 292, y: 493, width: 440, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 292, y: 539, width: 440, height: 48))
        XCTAssertEqual(layout.content, CGRect(x: 292, y: 619, width: 440, height: 94))
        XCTAssertEqual(layout.actions, [CGRect(x: 292, y: 914, width: 440, height: 50)])
        XCTAssertEqual(layout.actions[0].maxY, 980 - 16)
        XCTAssertEqual(layout.keyboardOffset, 0)
    }

    /// A caption needs art to sit under; without one it takes no room.
    func testACaptionWithoutArtTakesNoRoom() {
        let bare = CloudStageLayout(size: phone, safeArea: barred, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                                    content: .fixed(width: 0, height: 0), actions: [.init(height: 50)])
        let captioned = CloudStageLayout(size: phone, safeArea: barred, caption: caption, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 48),
                                         content: .fixed(width: 0, height: 0), actions: [.init(height: 50)])
        XCTAssertEqual(captioned, bare)
        XCTAssertEqual(bare.caption, .zero)
    }

    // MARK: An invite

    /// The inviter's pair centred, and the status line under it as tall as
    /// asked (the picture is the step's art).
    func testAnInvitesPartsSitAtFixedPlaces() {
        let layout = CloudInviteLayout(width: 345, inviterLabel: 120, status: 72)
        XCTAssertEqual(layout.inviterPicture, CGRect(x: 96.5, y: 0, width: 24, height: 24))
        XCTAssertEqual(layout.inviterLabel, CGRect(x: 128.5, y: 0, width: 120, height: 24))
        XCTAssertEqual(layout.status, CGRect(x: 0, y: 42, width: 345, height: 72))
        XCTAssertEqual(layout.height, 114)
    }

    /// The title is drawn at its full size when that is one line, at the
    /// largest size under it that is when not, and never under the least.
    func testAnInvitesTitleIsDrawnAtTheSizeThatKeepsItOnOneLine() {
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 28) { _ in true }, 28)
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 28) { $0 <= 24 }, 24)
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 28) { $0 <= 24.5 }, 24, "whole points")
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 28) { _ in false }, 20, "then it wraps")
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 28, least: 26) { _ in false }, 26)
        XCTAssertEqual(CloudInviteLayout.titleSize(full: 18) { _ in false }, 18, "never grown to the least")
        var asked: [CGFloat] = []
        _ = CloudInviteLayout.titleSize(full: 28) { asked.append($0); return $0 <= 26 }
        XCTAssertEqual(asked, [28, 27, 26], "nothing smaller is tried once one fits")
    }

    /// Only the inviter's pair follows the name's width; nothing else moves.
    func testOnlyTheInvitersPairFollowsItsName() {
        let short = CloudInviteLayout(width: 345, inviterLabel: 60, status: 72)
        let long = CloudInviteLayout(width: 345, inviterLabel: 900, status: 72)
        XCTAssertEqual(long.inviterLabel, CGRect(x: 32, y: 0, width: 313, height: 24))
        XCTAssertEqual(long.inviterPicture.minX, 0)
        XCTAssertEqual(short.inviterPicture.minX, 126.5)
        XCTAssertEqual(short.status, long.status)
    }

    // MARK: The plugins step

    /// GitHub's card: its picture with the name centred beside it, the
    /// three points each with its glyph, and Connect across the card's
    /// inside, 20 in from every side.
    func testTheGitHubCardStacksItsPictureItsPointsAndConnect() {
        let layout = OnboardingGitHubCardLayout(width: 345, name: 24, pitch: 19, points: [20, 20, 20], button: 50)
        XCTAssertEqual(OnboardingGitHubCardLayout.nameWidth(345), 235)
        XCTAssertEqual(OnboardingGitHubCardLayout.pointWidth(345), 277)
        XCTAssertEqual(layout.picture, CGRect(x: 20, y: 20, width: 56, height: 56))
        XCTAssertEqual(layout.name, CGRect(x: 90, y: 26.5, width: 235, height: 24), "the name over the pitch, the two centred on the picture")
        XCTAssertEqual(layout.pitch, CGRect(x: 90, y: 50.5, width: 235, height: 19))
        XCTAssertEqual(layout.points.map(\.icon), [
            CGRect(x: 20, y: 93, width: 18, height: 18), CGRect(x: 20, y: 123, width: 18, height: 18), CGRect(x: 20, y: 153, width: 18, height: 18),
        ])
        XCTAssertEqual(layout.points.map(\.text), [
            CGRect(x: 48, y: 92, width: 277, height: 20), CGRect(x: 48, y: 122, width: 277, height: 20), CGRect(x: 48, y: 152, width: 277, height: 20),
        ])
        XCTAssertEqual(layout.button, CGRect(x: 20, y: 192, width: 305, height: 50))
        XCTAssertEqual(layout.height, 262)
    }

    /// Bigger text grows the card by what it grows: words taller than
    /// the picture centre the picture on them, a point of two lines keeps
    /// its glyph in its middle, and one shorter than its glyph is centred
    /// on the glyph.
    func testTheGitHubCardGrowsWithItsWords() {
        let layout = OnboardingGitHubCardLayout(width: 272, name: 70, pitch: 38, points: [40, 20, 12], button: 62)
        XCTAssertEqual(layout.picture, CGRect(x: 20, y: 46, width: 56, height: 56))
        XCTAssertEqual(layout.name, CGRect(x: 90, y: 20, width: 162, height: 70))
        XCTAssertEqual(layout.pitch, CGRect(x: 90, y: 90, width: 162, height: 38))
        XCTAssertEqual(layout.points.map(\.icon.minY), [155, 195, 224])
        XCTAssertEqual(layout.points.map(\.text), [
            CGRect(x: 48, y: 144, width: 204, height: 40), CGRect(x: 48, y: 194, width: 204, height: 20), CGRect(x: 48, y: 227, width: 204, height: 12),
        ])
        XCTAssertEqual(layout.button, CGRect(x: 20, y: 262, width: 232, height: 62))
        XCTAssertEqual(layout.height, 344)
        // Connected or not, the card is the same: nothing in it depends on its state.
        XCTAssertEqual(layout, OnboardingGitHubCardLayout(width: 272, name: 70, pitch: 38, points: [40, 20, 12], button: 62))
    }

    /// A tools card: the backdrop across the top at its picture's shape,
    /// the words under the drawing's corner, five logos across its inside.
    func testAToolCardPutsItsWordsUnderTheDrawingsCornerAndFiveLogosAcross() {
        let layout = OnboardingToolCardLayout(width: 345, pitch: 58, note: 19, tiles: 5)
        XCTAssertEqual(layout.art, CGRect(x: 0, y: 0, width: 345, height: 190))
        XCTAssertEqual(layout.scrim, CGRect(x: 0, y: 114, width: 345, height: 76), "the backdrop's last two fifths fade into the card")
        XCTAssertEqual(layout.pitch, CGRect(x: 20, y: 83, width: 305, height: 58))
        XCTAssertEqual(layout.note, CGRect(x: 20, y: 145, width: 305, height: 19))
        XCTAssertEqual(layout.tiles, [
            CGRect(x: 20, y: 180, width: 51, height: 51), CGRect(x: 83.5, y: 180, width: 51, height: 51), CGRect(x: 147, y: 180, width: 51, height: 51),
            CGRect(x: 210.5, y: 180, width: 51, height: 51), CGRect(x: 274, y: 180, width: 51, height: 51),
        ])
        XCTAssertEqual(layout.tileRadius, 12.75)
        XCTAssertEqual(layout.height, 251)
        XCTAssertGreaterThanOrEqual(layout.pitch.minY, OnboardingToolCardLayout.artSafe(345).maxY, "the words start under the drawing")
        XCTAssertEqual(OnboardingToolCardLayout.textWidth(345), 305)
    }

    /// The logos shrink before they crowd and spread before they grow:
    /// five across on the smallest phone and on a tablet's column, 56 at
    /// most, the last ending where the words do.
    func testAToolCardsLogosFitFiveAcrossOnEveryWidth() {
        let small = OnboardingToolCardLayout(width: 272, pitch: 58, note: 19, tiles: 5)
        XCTAssertEqual(small.tiles.map(\.minX), [20, 69, 118, 167, 216])
        XCTAssertEqual(small.tiles[0].size, CGSize(width: 36, height: 36))
        XCTAssertEqual(small.art.height, 150)
        XCTAssertEqual(small.pitch.minY, 65)
        XCTAssertEqual(small.height, 65 + 58 + 4 + 19 + 16 + 36 + 20)

        let wide = OnboardingToolCardLayout(width: 440, pitch: 58, note: 19, tiles: 5)
        XCTAssertEqual(wide.tiles.map(\.minX), [20, 106, 192, 278, 364])
        XCTAssertEqual(wide.tiles[0].size, CGSize(width: 56, height: 56))
        XCTAssertEqual(wide.art, CGRect(x: 0, y: 0, width: 440, height: 242))
        XCTAssertEqual(wide.scrim, CGRect(x: 0, y: 145, width: 440, height: 97))
        XCTAssertEqual(wide.pitch.minY, 106)
        XCTAssertEqual(wide.height, 279)
        for width: CGFloat in [272, 327, 345, 354, 382, 440] {
            let layout = OnboardingToolCardLayout(width: width, pitch: 58, note: 19, tiles: 5)
            XCTAssertEqual(layout.tiles.last?.maxX ?? 0, width - 20, accuracy: 0.001, "width \(width)")
            XCTAssertGreaterThanOrEqual(layout.tiles[1].minX - layout.tiles[0].maxX, 12, "width \(width)")
            XCTAssertGreaterThanOrEqual(layout.pitch.minY, OnboardingToolCardLayout.artSafe(width).maxY, "width \(width)")
        }
    }

    /// A card with fewer tools keeps the five's places, from the leading
    /// side, and its height; a taller note pushes only the logos down.
    func testAToolCardWithFewerToolsKeepsTheirPlaces() {
        let five = OnboardingToolCardLayout(width: 345, pitch: 58, note: 19, tiles: 5)
        let two = OnboardingToolCardLayout(width: 345, pitch: 58, note: 19, tiles: 2)
        XCTAssertEqual(two.tiles, Array(five.tiles.prefix(2)))
        XCTAssertEqual(two.height, five.height)
        XCTAssertEqual(OnboardingToolCardLayout(width: 345, pitch: 58, note: 19, tiles: 9).tiles, five.tiles, "never more than five")
        XCTAssertEqual(OnboardingToolCardLayout(width: 345, pitch: 58, note: 19, tiles: 0).tiles, [])
        let wrapped = OnboardingToolCardLayout(width: 345, pitch: 58, note: 38, tiles: 5)
        XCTAssertEqual(wrapped.pitch, five.pitch)
        XCTAssertEqual(wrapped.tiles[0].minY, five.tiles[0].minY + 19)
        XCTAssertEqual(wrapped.height, five.height + 19)
    }

    /// A step that scrolls whole is whole down to a little over its
    /// action (1.8 of the way up from the foot to its middle), then fades
    /// along home's dock's curve, nine tenths gone at the screen's foot.
    func testAWholeScrollingStepFadesAtItsFoot() {
        let stops = CloudStageLayout.footFade(height: 800, from: 700)
        XCTAssertEqual(stops.count, 26)
        XCTAssertEqual(stops[0], .init(location: 0, alpha: 1))
        XCTAssertEqual(stops[1].location, 0.775, accuracy: 0.000_001, "from 180 over the foot, the action's middle 100 over it")
        XCTAssertEqual(stops[1].alpha, 1)
        XCTAssertEqual(stops[13].location, 0.8875, accuracy: 0.000_001)
        XCTAssertEqual(stops[13].alpha, 0.7172, accuracy: 0.0002)
        XCTAssertEqual(stops[25].location, 1)
        XCTAssertEqual(stops[25].alpha, 0.1, accuracy: 0.000_001)
        XCTAssertEqual(zip(stops, stops.dropFirst()).filter { $0.location > $1.location || $0.alpha < $1.alpha }.count, 0, "down the screen, never back")
    }

    /// With no action over it, the step is whole.
    func testAWholeScrollingStepWithoutAnActionDoesNotFade() {
        XCTAssertEqual(CloudStageLayout.footFade(height: 800, from: 800).map(\.alpha), [1, 1])
        // Over a text action: gone by the action, for good.
        let quiet = CloudStageLayout.quietFade(height: 800, clear: 700)
        XCTAssertEqual(quiet.map(\.alpha), [1, 1, 0, 0])
        XCTAssertLessThan(quiet[2].location, 700.0 / 800)
        XCTAssertGreaterThan(quiet[1].location, 600.0 / 800)
        XCTAssertEqual(CloudStageLayout.quietFade(height: 800, clear: 800).map(\.alpha), [1, 1])
        XCTAssertEqual(CloudStageLayout.footFade(height: 0, from: 0).map(\.alpha), [1, 1])
    }

    /// The step's column: GitHub's card and the needed rows 12 apart, the
    /// tool cards 16 under them and apart, the spinner last and only
    /// while it turns.
    func testThePluginsStepsColumn() {
        let items = OnboardingToolsLayout.items(rows: [262, 96], cards: [251, 251, 251], spinner: false)
        let stack = CloudColumnLayout.stack(items, width: 345)
        XCTAssertEqual(stack.frames.prefix(5).map(\.minY), [0, 274, 386, 653, 920])
        XCTAssertEqual(stack.frames.prefix(5).map(\.width), [345, 345, 345, 345, 345])
        XCTAssertEqual(stack.height, 1171, "a spinner at rest takes no room")
        XCTAssertEqual(stack.frames[5].height, 0)

        let loading = CloudColumnLayout.stack(OnboardingToolsLayout.items(rows: [], cards: [], spinner: true), width: 345)
        XCTAssertEqual(loading.frames, [CGRect(x: 150.5, y: 0, width: 44, height: 44)])
        let alone = CloudColumnLayout.stack(OnboardingToolsLayout.items(rows: [262], cards: [251], spinner: false), width: 345)
        XCTAssertEqual(alone.frames[1].minY, 278, "the first card 16 under GitHub's")
    }

    /// Add a card's perks: one card, each row's emoji level with its title,
    /// a row as tall as its words or the emoji, whichever is taller.
    func testThePerksStackInOneCard() {
        let layout = OnboardingPerksLayout(width: 345, rows: [(22, 20), (22, 40), (22, 0)])
        XCTAssertEqual(OnboardingPerksLayout.textWidth(345), 269)
        XCTAssertEqual(layout.rows.map(\.emoji), [
            CGRect(x: 16, y: 16, width: 32, height: 32),
            CGRect(x: 16, y: 76, width: 32, height: 32),
            CGRect(x: 16, y: 156, width: 32, height: 32),
        ])
        XCTAssertEqual(layout.rows.map(\.title), [
            CGRect(x: 60, y: 16, width: 269, height: 22),
            CGRect(x: 60, y: 76, width: 269, height: 22),
            CGRect(x: 60, y: 156, width: 269, height: 22),
        ])
        XCTAssertEqual(layout.rows.map(\.detail), [
            CGRect(x: 60, y: 40, width: 269, height: 20),
            CGRect(x: 60, y: 100, width: 269, height: 40),
            CGRect(x: 60, y: 178, width: 269, height: 0),
        ])
        XCTAssertEqual(layout.height, 204, "the last row is the emoji's 32 tall; 16 under it")
        XCTAssertEqual(OnboardingPerksLayout(width: 345, rows: []).height, 0)
    }

    /// Add credit's amounts: one row of equal pills, 12 apart, across the column.
    func testTheAmountsShareOneRow() {
        let layout = OnboardingAmountsLayout(width: 345, count: 3)
        XCTAssertEqual(layout.pills, [
            CGRect(x: 0, y: 0, width: 107, height: 56),
            CGRect(x: 119, y: 0, width: 107, height: 56),
            CGRect(x: 238, y: 0, width: 107, height: 56),
        ])
        XCTAssertEqual(layout.height, 56)
        XCTAssertEqual(OnboardingAmountsLayout(width: 345, count: 1).pills, [CGRect(x: 0, y: 0, width: 345, height: 56)])
        XCTAssertEqual(OnboardingAmountsLayout(width: 345, count: 0).pills, [])
        XCTAssertEqual(OnboardingAmountsLayout(width: 345, count: 0).height, 0)
        XCTAssertEqual(OnboardingAmountsLayout.label(in: CGSize(width: 107, height: 56), height: 24), CGRect(x: 0, y: 16, width: 107, height: 24))
    }
}
