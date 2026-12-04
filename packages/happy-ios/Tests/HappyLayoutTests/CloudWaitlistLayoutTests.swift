import XCTest
@testable import HappyLayout

/// Happy Cloud's waitlist moves nothing: the welcome's slides (art, title,
/// dots) are exactly where they are whether it offers Join waitlist or shows
/// the sign-in; the first screen's art and title are where the welcome's
/// are; and Reserve your team handle and You're on the waitlist keep their
/// art and title there too. On the smallest phone the app supports (an
/// iPhone SE, 375 × 667) and a large one (an iPhone 17 Pro Max, 440 × 956).
///
/// The words are measured as the screens draw them at the default text
/// size: line counts from CoreText with the app's IBM Plex at each column's
/// width (327 on the SE, 392 on the Pro Max), times each style's fixed line
/// height. The bar is 44 tall.
final class CloudWaitlistLayoutTests: XCTestCase {
    struct Phone {
        let size: CGSize
        /// The first screen's: no bar.
        let safeArea: LayoutInsets
        /// Line counts of the first screen's slides and the welcome's.
        let startTitles: [Int], startBodies: [Int]
        let cloudTitles: [Int], cloudBodies: [Int]
        /// The welcome's slides selling it first (variants B and C).
        let sellingTitles: [Int], sellingBodies: [Int]
        /// Reserve your team handle's title and line, and You're on the
        /// waitlist's (with an email).
        let reserveLines: (title: Int, body: Int)
        let waitlistLines: (title: Int, body: Int)

        /// A step's: under the bar.
        var stageSafeArea: LayoutInsets {
            LayoutInsets(top: safeArea.top + 44, left: safeArea.left, bottom: safeArea.bottom, right: safeArea.right)
        }
        var column: CGFloat { StartLayout.column(width: size.width - safeArea.horizontal) }
    }

    static let se = Phone(size: CGSize(width: 375, height: 667), safeArea: LayoutInsets(top: 20),
                          startTitles: [2, 1, 1, 2], startBodies: [2, 2, 2, 2], cloudTitles: [1, 1, 2, 1, 1], cloudBodies: [2, 2, 2, 3, 3],
                          sellingTitles: [1, 1, 2, 1, 1], sellingBodies: [2, 2, 2, 3, 3],
                          reserveLines: (2, 2), waitlistLines: (1, 3))
    static let proMax = Phone(size: CGSize(width: 440, height: 956), safeArea: LayoutInsets(top: 62, bottom: 34),
                              startTitles: [2, 1, 1, 1], startBodies: [2, 1, 2, 1], cloudTitles: [1, 1, 1, 1, 1], cloudBodies: [2, 2, 2, 3, 2],
                              sellingTitles: [1, 1, 1, 1, 1], sellingBodies: [2, 2, 2, 3, 2],
                              reserveLines: (1, 2), waitlistLines: (1, 3))

    /// The words being compared (`StartVariant`): P sells on the first
    /// screen with a paragraph over the toggle; A, B and C don't, and B and
    /// C's welcome opens on the selling points.
    enum Variant: CaseIterable {
        case p, a, b, c
        var hasNote: Bool { self == .p }
        var sells: Bool { self == .b || self == .c }
    }

    /// The welcome's slides in `variant`.
    static func cloudSlides(_ phone: Phone, _ variant: Variant) -> [StartLayout.Slide] {
        variant.sells ? slides(phone.sellingTitles, phone.sellingBodies) : slides(phone.cloudTitles, phone.cloudBodies)
    }

    /// A slide title's line, a line's, and the quiet notes'.
    static let titleLine: CGFloat = 34, bodyLine: CGFloat = 24, noteLine: CGFloat = 18
    static let pill: CGFloat = 50
    static let startDots = CGSize(width: 88, height: 26), cloudDots = CGSize(width: 108, height: 26)

    static func slides(_ titles: [Int], _ bodies: [Int]) -> [StartLayout.Slide] {
        zip(titles, bodies).map { title, body in
            StartLayout.Slide(title: .fixed(width: 0, height: CGFloat(title) * titleLine), body: .fixed(width: 0, height: CGFloat(body) * bodyLine))
        }
    }

    /// The first screen: Happy Cloud's paragraph (three lines on both
    /// phones), the toggle, Start, "or", Scan QR code, its slides no lower
    /// than the welcome's can be. The paragraph is measured whichever half
    /// of the toggle is chosen (hidden on Self Hosted), so the toggle feeds
    /// the layout nothing and moves nothing.
    /// Start is measured with the wider of its two labels (every one is
    /// under the 280 minimum: "Join the Happy Cloud waitlist" is 231 + 48).
    static func home(_ phone: Phone, _ variant: Variant = .p) -> StartLayout {
        let cloud = cloudSlides(phone, variant)
        return StartLayout(size: phone.size, safeArea: phone.safeArea, button: CGSize(width: 279, height: pill), cloud: CGSize(width: 160, height: pill),
                           separator: CGSize(width: 14, height: 20), note: variant.hasNote ? CGSize(width: phone.column, height: 3 * noteLine) : .zero,
                           slides: slides(phone.startTitles, phone.startBodies), dots: startDots, toggle: 48,
                           galleryAtMost: CloudWelcomeLayout.lowestGallery(size: phone.size, safeArea: phone.safeArea, pill: pill, slides: cloud, dots: cloudDots))
    }

    /// The first screen before the waitlist (main): no paragraph, its
    /// slides centred whatever the welcome does.
    static func main(_ phone: Phone) -> StartLayout {
        StartLayout(size: phone.size, safeArea: phone.safeArea, button: CGSize(width: 260, height: pill), cloud: CGSize(width: 160, height: pill),
                    separator: CGSize(width: 14, height: 20), slides: slides(phone.startTitles, phone.startBodies), dots: startDots, toggle: 48)
    }

    /// Happy Cloud's welcome, offering Join waitlist (`offering`) or not:
    /// the sign-in's four pills are laid out either way.
    static func welcome(_ phone: Phone, offering: Bool, _ variant: Variant = .p) -> CloudWelcomeLayout {
        let pill = CGSize(width: 240, height: pill)
        return CloudWelcomeLayout(size: phone.size, safeArea: phone.safeArea, button: pill, google: pill, secondary: pill, tertiary: pill,
                                  join: offering ? CGSize(width: 150, height: Self.pill) : .zero,
                                  joinNote: offering ? CGSize(width: 280, height: 2 * noteLine) : .zero,
                                  slides: cloudSlides(phone, variant), dots: cloudDots, startGallery: home(phone, variant).gallery.minY)
    }

    /// A waitlist step, its art kept where the first screen's is.
    static func stage(_ phone: Phone, lines: (title: Int, body: Int), content: CGFloat, _ variant: Variant = .p) -> CloudStageLayout {
        let start = home(phone, variant)
        return CloudStageLayout(size: phone.size, safeArea: phone.stageSafeArea, art: start.art.width,
                                title: .fixed(width: 0, height: CGFloat(lines.title) * titleLine),
                                body: .fixed(width: 0, height: CGFloat(lines.body) * bodyLine),
                                content: .fixed(width: 0, height: content), titleLine: titleLine, bodyLine: bodyLine,
                                anchor: CloudStageLayout.Anchor(start: start), actions: [.init(height: pill)])
    }

    /// Reserve your team handle: the field and its status line's room.
    static func reserve(_ phone: Phone, _ variant: Variant = .p) -> CloudStageLayout {
        stage(phone, lines: phone.reserveLines, content: 58 + 12 + 2 * bodyLine, variant)
    }
    /// You're on the waitlist: the handle's card.
    static func waitlisted(_ phone: Phone, _ variant: Variant = .p) -> CloudStageLayout {
        stage(phone, lines: phone.waitlistLines, content: CloudServerRowLayout.Metrics.height, variant)
    }

    // MARK: Every variant

    /// What holds whichever words are shown: the welcome's offer and
    /// sign-in are laid out alike; the art and title are the same on the
    /// first screen, the welcome and the waitlist's steps; Start, the
    /// toggle, "or" and Scan QR code are where main has them and the screen
    /// is no taller than main's. Without the paragraph (A, B, C) nothing
    /// else is reserved, and the art and title are main's too, but where
    /// main's art jumped going to the welcome (the SE): there they are the
    /// welcome's, as high as it can put its own over its pills.
    func testEveryVariantKeepsItsGuarantees() {
        for variant in Variant.allCases {
            for phone in [Self.se, Self.proMax] {
                let home = Self.home(phone, variant), main = Self.main(phone)
                let offer = Self.welcome(phone, offering: true, variant), signIn = Self.welcome(phone, offering: false, variant)
                let label = "\(variant) on \(phone.size)"
                XCTAssertEqual(offer.start.gallery, signIn.start.gallery, label)
                XCTAssertEqual(offer.start.titles, signIn.start.titles, label)
                XCTAssertEqual(offer.start.dots, signIn.start.dots, label)
                XCTAssertEqual(offer.button, signIn.button, label)
                XCTAssertEqual(offer.tertiary, signIn.tertiary, label)
                XCTAssertEqual(offer.start.contentHeight, signIn.start.contentHeight, label)
                XCTAssertEqual(offer.join, offer.button, label)
                let art = home.gallery.minY + home.art.minY, title = home.gallery.minY + home.titles[0].minY
                XCTAssertEqual(offer.start.gallery.minY + offer.start.art.minY, art, "\(label): the art jumps to the welcome")
                XCTAssertEqual(offer.start.gallery.minY + offer.start.titles[0].minY, title, "\(label): the title jumps to the welcome")
                for stage in [Self.reserve(phone, variant), Self.waitlisted(phone, variant)] {
                    XCTAssertEqual(stage.art.minY, art, "\(label): the art jumps to a waitlist step")
                    XCTAssertEqual(stage.title.minY, title, "\(label): the title jumps to a waitlist step")
                }
                XCTAssertEqual(home.button, main.button, label)
                XCTAssertEqual(home.toggle, main.toggle, label)
                XCTAssertEqual(home.separator, main.separator, label)
                XCTAssertEqual(home.cloud, main.cloud, label)
                XCTAssertEqual(home.contentHeight, main.contentHeight, "\(label) scrolls more than main")
                // The welcome scrolls no more than main's did (its own block, unchanged).
                XCTAssertEqual(offer.start.contentHeight, Self.welcome(phone, offering: false, .a).start.contentHeight, label)
                guard !variant.hasNote else { continue }
                XCTAssertEqual(home.note, .zero, label)
                let lowest = CloudWelcomeLayout.lowestGallery(size: phone.size, safeArea: phone.safeArea, pill: Self.pill,
                                                              slides: Self.cloudSlides(phone, variant), dots: Self.cloudDots)
                XCTAssertEqual(home.gallery.minY, min(main.gallery.minY, lowest), label)
            }
        }
    }

    /// A, B and C on both phones: the first screen is main's but for the
    /// SE's slides, 18.5 higher, where main's welcome already put its own.
    func testTheVariantsFrames() {
        for variant in [Variant.a, .b, .c] {
            let se = Self.home(Self.se, variant), proMax = Self.home(Self.proMax, variant)
            XCTAssertEqual(se.gallery.minY + se.art.minY, 88)
            XCTAssertEqual(se.gallery.minY + se.titles[0].minY, 208)
            XCTAssertEqual(se.toggle, CGRect(x: 47.5, y: 435, width: 280, height: 48))
            XCTAssertEqual(se.button, CGRect(x: 47.5, y: 499, width: 280, height: 50))
            XCTAssertEqual(proMax.gallery.minY + proMax.art.minY, 255)
            XCTAssertEqual(proMax.gallery.minY + proMax.titles[0].minY, 375)
            XCTAssertEqual(proMax.toggle, CGRect(x: 80, y: 690, width: 280, height: 48))
            XCTAssertEqual(proMax.button, CGRect(x: 80, y: 754, width: 280, height: 50))
            let seWelcome = Self.welcome(Self.se, offering: true, variant), proMaxWelcome = Self.welcome(Self.proMax, offering: true, variant)
            XCTAssertEqual(seWelcome.join, CGRect(x: 47.5, y: 422, width: 280, height: 50))
            XCTAssertEqual(seWelcome.joinNote, CGRect(x: 47.5, y: 480, width: 280, height: 36))
            XCTAssertEqual(seWelcome.start.dots.minY + seWelcome.start.gallery.minY, 380)
            XCTAssertEqual(proMaxWelcome.join, CGRect(x: 80, y: 662, width: 280, height: 50))
            XCTAssertEqual(proMaxWelcome.joinNote, CGRect(x: 80, y: 720, width: 280, height: 36))
            XCTAssertEqual(proMaxWelcome.start.dots.minY + proMaxWelcome.start.gallery.minY, 513)
        }
    }

    // MARK: The welcome: offer and sign-in

    func testJoinWaitlistMovesNothingOnTheWelcome() {
        for phone in [Self.se, Self.proMax] {
            let offer = Self.welcome(phone, offering: true), signIn = Self.welcome(phone, offering: false)
            XCTAssertEqual(offer.start.gallery, signIn.start.gallery)
            XCTAssertEqual(offer.start.art, signIn.start.art)
            XCTAssertEqual(offer.start.titles, signIn.start.titles)
            XCTAssertEqual(offer.start.dots, signIn.start.dots)
            XCTAssertEqual(offer.button, signIn.button, "the sign-in keeps its place under Join waitlist")
            XCTAssertEqual(offer.tertiary, signIn.tertiary)
            XCTAssertEqual(offer.start.contentHeight, signIn.start.contentHeight)
            // Join waitlist lies on Apple's pill, its note under it, clear of the pills' bottom.
            XCTAssertEqual(offer.join, offer.button)
            XCTAssertEqual(offer.joinNote.minY, offer.join.maxY + 8)
            XCTAssertLessThanOrEqual(offer.joinNote.maxY, offer.tertiary.maxY)
        }
    }

    func testTheWelcomeOnTheSmallestPhone() {
        let offer = Self.welcome(Self.se, offering: true)
        XCTAssertEqual(offer.start.gallery, CGRect(x: 0, y: 73.5, width: 375, height: 318))
        XCTAssertEqual(offer.start.art, CGRect(x: 139.5, y: 0, width: 96, height: 96))
        XCTAssertEqual(offer.start.titles[0], CGRect(x: 24, y: 120, width: 327, height: 34))
        XCTAssertEqual(offer.start.dots, CGRect(x: 133.5, y: 292, width: 108, height: 26))
        XCTAssertEqual(offer.start.art, CGRect(x: 139.5, y: 0, width: 96, height: 96))
        XCTAssertEqual(offer.button, CGRect(x: 47.5, y: 422, width: 280, height: 50))
        XCTAssertEqual(offer.google, CGRect(x: 47.5, y: 484, width: 280, height: 50))
        XCTAssertEqual(offer.secondary, CGRect(x: 47.5, y: 546, width: 280, height: 50))
        XCTAssertEqual(offer.tertiary, CGRect(x: 47.5, y: 608, width: 280, height: 50))
        XCTAssertEqual(offer.join, CGRect(x: 47.5, y: 422, width: 280, height: 50))
        XCTAssertEqual(offer.joinNote, CGRect(x: 47.5, y: 480, width: 280, height: 36))
        // The sign-in's four pills outgrow the SE's 647, as before the waitlist: it scrolls by 15.
        XCTAssertEqual(offer.start.contentHeight, 662)
    }

    func testTheWelcomeOnALargePhone() {
        let offer = Self.welcome(Self.proMax, offering: true)
        XCTAssertEqual(offer.start.gallery, CGRect(x: 0, y: 222, width: 440, height: 284))
        XCTAssertEqual(offer.start.art, CGRect(x: 172, y: 0, width: 96, height: 96))
        XCTAssertEqual(offer.start.titles[0], CGRect(x: 24, y: 120, width: 392, height: 34))
        XCTAssertEqual(offer.start.dots, CGRect(x: 166, y: 258, width: 108, height: 26))
        XCTAssertEqual(offer.button, CGRect(x: 80, y: 662, width: 280, height: 50))
        XCTAssertEqual(offer.tertiary, CGRect(x: 80, y: 848, width: 280, height: 50))
        XCTAssertEqual(offer.join, CGRect(x: 80, y: 662, width: 280, height: 50))
        XCTAssertEqual(offer.joinNote, CGRect(x: 80, y: 720, width: 280, height: 36))
    }

    // MARK: The first screen and the welcome

    func testTheFirstScreensArtAndTitleAreTheWelcomes() {
        for phone in [Self.se, Self.proMax] {
            let home = Self.home(phone), welcome = Self.welcome(phone, offering: true)
            XCTAssertEqual(home.gallery.minY + home.art.minY, welcome.start.gallery.minY + welcome.start.art.minY, "the art jumps")
            XCTAssertEqual(home.art, welcome.start.art)
            XCTAssertEqual(home.gallery.minY + home.titles[0].minY, welcome.start.gallery.minY + welcome.start.titles[0].minY, "the title jumps")
        }
    }

    /// The paragraph's room comes from over the toggle: Start, the toggle,
    /// "or" and Scan QR code are where main has them, and the screen is no
    /// taller (the SE doesn't scroll, as on main). The slides rise into
    /// their own margins instead; the paragraph sits 8 over the toggle, at
    /// least 4 under the dots.
    func testTheParagraphTakesItsRoomFromOverTheToggle() {
        for phone in [Self.se, Self.proMax] {
            let home = Self.home(phone), main = Self.main(phone)
            XCTAssertEqual(home.button, main.button, "Start moved")
            XCTAssertEqual(home.toggle, main.toggle, "the toggle moved")
            XCTAssertEqual(home.separator, main.separator)
            XCTAssertEqual(home.cloud, main.cloud, "Scan QR code moved")
            XCTAssertEqual(home.bottomPadding, main.bottomPadding, "the next screen's button sits elsewhere")
            XCTAssertEqual(home.contentHeight, main.contentHeight, "it scrolls more than main")
            XCTAssertEqual(home.note.maxY + 8, home.toggle.minY)
            XCTAssertGreaterThanOrEqual(home.note.minY - home.gallery.maxY, 4, "the dots run into the paragraph")
            XCTAssertGreaterThanOrEqual(home.gallery.minY, phone.safeArea.top + 52, "the slides run under the top row")
        }
    }

    func testTheFirstScreenOnTheSmallestPhone() {
        let home = Self.home(Self.se), main = Self.main(Self.se)
        XCTAssertEqual(home.gallery, CGRect(x: 0, y: 73.5, width: 375, height: 294))
        XCTAssertEqual(home.art, CGRect(x: 139.5, y: 0, width: 96, height: 96))
        XCTAssertEqual(home.titles[0], CGRect(x: 24, y: 120, width: 327, height: 68))
        XCTAssertEqual(home.note, CGRect(x: 24, y: 373, width: 327, height: 54))
        XCTAssertEqual(home.toggle, CGRect(x: 47.5, y: 435, width: 280, height: 48))
        XCTAssertEqual(home.button, CGRect(x: 47.5, y: 499, width: 280, height: 50))
        XCTAssertEqual(home.separator, CGRect(x: 180.5, y: 561, width: 14, height: 20))
        XCTAssertEqual(home.cloud, CGRect(x: 47.5, y: 593, width: 280, height: 50))
        XCTAssertEqual(home.contentHeight, 647, "the SE's whole viewport: no scroll, as on main")
        // Main's slides, 33 lower: there the welcome after it put its own 18.5 higher.
        XCTAssertEqual(main.gallery.minY, 106.5)
    }

    func testTheFirstScreenOnALargePhone() {
        let home = Self.home(Self.proMax), main = Self.main(Self.proMax)
        XCTAssertEqual(home.gallery, CGRect(x: 0, y: 222, width: 440, height: 294))
        XCTAssertEqual(home.titles[0], CGRect(x: 24, y: 120, width: 392, height: 68))
        XCTAssertEqual(home.note, CGRect(x: 24, y: 628, width: 392, height: 54))
        XCTAssertEqual(home.toggle, CGRect(x: 80, y: 690, width: 280, height: 48))
        XCTAssertEqual(home.button, CGRect(x: 80, y: 754, width: 280, height: 50))
        XCTAssertEqual(home.cloud, CGRect(x: 80, y: 848, width: 280, height: 50))
        XCTAssertEqual(home.contentHeight, 860)
        // Main's slides, 33 lower.
        XCTAssertEqual(main.gallery.minY, 255)
    }

    // MARK: Reserve your team handle and You're on the waitlist

    func testTheWaitlistStepsKeepTheArtWhereTheSlidesHaveIt() {
        for phone in [Self.se, Self.proMax] {
            let home = Self.home(phone)
            let art = home.art.offsetBy(dx: 0, dy: home.gallery.minY)
            let title = home.gallery.minY + home.titles[0].minY
            for (name, stage) in [("reserve", Self.reserve(phone)), ("waitlisted", Self.waitlisted(phone))] {
                XCTAssertEqual(stage.art, art, "\(name)'s art jumps")
                XCTAssertTrue(stage.artShown)
                XCTAssertEqual(stage.title.minY, title, "\(name)'s title jumps")
                XCTAssertGreaterThanOrEqual(stage.actions[0].minY - stage.content.maxY, CloudStageLayout.Metrics.actionsGap, "\(name) runs into its action")
            }
        }
    }

    func testTheWaitlistStepsOnTheSmallestPhone() {
        let reserve = Self.reserve(Self.se)
        XCTAssertEqual(reserve.art, CGRect(x: 139.5, y: 73.5, width: 96, height: 96))
        XCTAssertEqual(reserve.title, CGRect(x: 24, y: 193.5, width: 327, height: 68))
        XCTAssertEqual(reserve.body, CGRect(x: 24, y: 273.5, width: 327, height: 48))
        XCTAssertEqual(reserve.content, CGRect(x: 24, y: 353.5, width: 327, height: 118))
        XCTAssertEqual(reserve.actions, [CGRect(x: 24, y: 585, width: 327, height: 50)])
        let waitlisted = Self.waitlisted(Self.se)
        XCTAssertEqual(waitlisted.art, CGRect(x: 139.5, y: 73.5, width: 96, height: 96))
        XCTAssertEqual(waitlisted.title, CGRect(x: 24, y: 193.5, width: 327, height: 34))
        XCTAssertEqual(waitlisted.body, CGRect(x: 24, y: 239.5, width: 327, height: 72))
        XCTAssertEqual(waitlisted.content, CGRect(x: 24, y: 343.5, width: 327, height: 76))
        XCTAssertEqual(waitlisted.actions, [CGRect(x: 24, y: 585, width: 327, height: 50)])
    }

    func testTheWaitlistStepsOnALargePhone() {
        let reserve = Self.reserve(Self.proMax)
        XCTAssertEqual(reserve.art, CGRect(x: 172, y: 222, width: 96, height: 96))
        XCTAssertEqual(reserve.title, CGRect(x: 24, y: 342, width: 392, height: 34))
        XCTAssertEqual(reserve.content, CGRect(x: 24, y: 468, width: 392, height: 118))
        let waitlisted = Self.waitlisted(Self.proMax)
        XCTAssertEqual(waitlisted.art, CGRect(x: 172, y: 222, width: 96, height: 96))
        XCTAssertEqual(waitlisted.title, CGRect(x: 24, y: 342, width: 392, height: 34))
        XCTAssertEqual(waitlisted.content, CGRect(x: 24, y: 492, width: 392, height: 76))
        XCTAssertEqual(waitlisted.actions, [CGRect(x: 24, y: 856, width: 392, height: 50)])
    }

    /// The lowest the welcome's slides can sit over its four pills. On main
    /// the SE's first screen centred its slides at 106.5, under this, so
    /// the art jumped 18.5 going to the welcome; the Pro Max's welcome
    /// could follow its 255. Now neither first screen is near it.
    func testTheWelcomesLowestSlides() {
        for (phone, lowest) in [(Self.se, CGFloat(88)), (Self.proMax, 362)] {
            XCTAssertEqual(CloudWelcomeLayout.lowestGallery(size: phone.size, safeArea: phone.safeArea, pill: Self.pill,
                                                            slides: Self.slides(phone.cloudTitles, phone.cloudBodies), dots: Self.cloudDots), lowest)
        }
    }

    /// Where the welcome can't come down to the first screen's centre (the
    /// four pills take the room), the first screen's slides rise to the
    /// welcome's; with room for both, each stays centred.
    func testTheFirstScreensSlidesSitNoLowerThanTheWelcomesCan() {
        let slides = Self.slides([1], [1])
        let free = StartLayout(size: Self.proMax.size, safeArea: Self.proMax.safeArea, button: CGSize(width: 260, height: 50), slides: slides, dots: Self.startDots)
        let capped = StartLayout(size: Self.proMax.size, safeArea: Self.proMax.safeArea, button: CGSize(width: 260, height: 50), slides: slides, dots: Self.startDots,
                                 galleryAtMost: free.gallery.minY - 40)
        XCTAssertEqual(capped.gallery.minY, free.gallery.minY - 40)
        let loose = StartLayout(size: Self.proMax.size, safeArea: Self.proMax.safeArea, button: CGSize(width: 260, height: 50), slides: slides, dots: Self.startDots,
                                galleryAtMost: free.gallery.minY + 40)
        XCTAssertEqual(loose.gallery, free.gallery)
    }
}
