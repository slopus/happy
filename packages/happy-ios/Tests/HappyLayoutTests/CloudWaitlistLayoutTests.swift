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
                          reserveLines: (2, 2), waitlistLines: (1, 3))
    static let proMax = Phone(size: CGSize(width: 440, height: 956), safeArea: LayoutInsets(top: 62, bottom: 34),
                              startTitles: [2, 1, 1, 1], startBodies: [2, 1, 2, 1], cloudTitles: [1, 1, 1, 1, 1], cloudBodies: [2, 2, 2, 3, 2],
                              reserveLines: (1, 2), waitlistLines: (1, 3))

    /// A slide title's line, a line's, and the quiet notes'.
    static let titleLine: CGFloat = 34, bodyLine: CGFloat = 24, noteLine: CGFloat = 18
    static let pill: CGFloat = 50
    static let startDots = CGSize(width: 88, height: 26), cloudDots = CGSize(width: 108, height: 26)

    static func slides(_ titles: [Int], _ bodies: [Int]) -> [StartLayout.Slide] {
        zip(titles, bodies).map { title, body in
            StartLayout.Slide(title: .fixed(width: 0, height: CGFloat(title) * titleLine), body: .fixed(width: 0, height: CGFloat(body) * bodyLine))
        }
    }

    /// The first screen: toggle, Start, Happy Cloud's two lines (two lines
    /// each on a phone), "or", Scan QR code, its slides no lower than the
    /// welcome's can be.
    static func home(_ phone: Phone) -> StartLayout {
        let cloud = slides(phone.cloudTitles, phone.cloudBodies)
        return StartLayout(size: phone.size, safeArea: phone.safeArea, button: CGSize(width: 260, height: pill), cloud: CGSize(width: 160, height: pill),
                           separator: CGSize(width: 14, height: 20), note: CGSize(width: phone.column, height: 4 * noteLine),
                           slides: slides(phone.startTitles, phone.startBodies), dots: startDots, toggle: 48,
                           galleryAtMost: CloudWelcomeLayout.lowestGallery(size: phone.size, safeArea: phone.safeArea, pill: pill, slides: cloud, dots: cloudDots))
    }

    /// Happy Cloud's welcome, offering Join waitlist (`offering`) or not:
    /// the sign-in's four pills are laid out either way.
    static func welcome(_ phone: Phone, offering: Bool) -> CloudWelcomeLayout {
        let pill = CGSize(width: 240, height: pill)
        return CloudWelcomeLayout(size: phone.size, safeArea: phone.safeArea, button: pill, google: pill, secondary: pill, tertiary: pill,
                                  join: offering ? CGSize(width: 150, height: Self.pill) : .zero,
                                  joinNote: offering ? CGSize(width: 280, height: 2 * noteLine) : .zero,
                                  slides: slides(phone.cloudTitles, phone.cloudBodies), dots: cloudDots, startGallery: home(phone).gallery.minY)
    }

    /// A waitlist step, its art kept where the first screen's is.
    static func stage(_ phone: Phone, lines: (title: Int, body: Int), content: CGFloat) -> CloudStageLayout {
        let start = home(phone)
        return CloudStageLayout(size: phone.size, safeArea: phone.stageSafeArea, art: start.art.width,
                                title: .fixed(width: 0, height: CGFloat(lines.title) * titleLine),
                                body: .fixed(width: 0, height: CGFloat(lines.body) * bodyLine),
                                content: .fixed(width: 0, height: content), titleLine: titleLine, bodyLine: bodyLine,
                                anchor: CloudStageLayout.Anchor(start: start), actions: [.init(height: pill)])
    }

    /// Reserve your team handle: the field and its status line's room.
    static func reserve(_ phone: Phone) -> CloudStageLayout { stage(phone, lines: phone.reserveLines, content: 58 + 12 + 2 * bodyLine) }
    /// You're on the waitlist: the handle's card.
    static func waitlisted(_ phone: Phone) -> CloudStageLayout { stage(phone, lines: phone.waitlistLines, content: CloudServerRowLayout.Metrics.height) }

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
        XCTAssertEqual(offer.start.gallery, CGRect(x: 0, y: 88, width: 375, height: 318))
        XCTAssertEqual(offer.start.art, CGRect(x: 139.5, y: 0, width: 96, height: 96))
        XCTAssertEqual(offer.start.titles[0], CGRect(x: 24, y: 120, width: 327, height: 34))
        XCTAssertEqual(offer.start.dots, CGRect(x: 133.5, y: 292, width: 108, height: 26))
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
        XCTAssertEqual(offer.start.gallery, CGRect(x: 0, y: 215, width: 440, height: 284))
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

    /// Happy Cloud's two lines keep their room on Self Hosted, so the
    /// toggle moves nothing; they sit 8 under Start.
    func testTheFirstScreenOnTheSmallestPhone() {
        let home = Self.home(Self.se)
        XCTAssertEqual(home.gallery, CGRect(x: 0, y: 88, width: 375, height: 294))
        XCTAssertEqual(home.art, CGRect(x: 139.5, y: 0, width: 96, height: 96))
        XCTAssertEqual(home.titles[0], CGRect(x: 24, y: 120, width: 327, height: 68))
        XCTAssertEqual(home.toggle, CGRect(x: 47.5, y: 398, width: 280, height: 48))
        XCTAssertEqual(home.button, CGRect(x: 47.5, y: 462, width: 280, height: 50))
        XCTAssertEqual(home.note, CGRect(x: 24, y: 520, width: 327, height: 72))
        XCTAssertEqual(home.separator, CGRect(x: 180.5, y: 604, width: 14, height: 20))
        XCTAssertEqual(home.cloud, CGRect(x: 47.5, y: 636, width: 280, height: 50))
        // The two lines wrap to four on a phone at 13: taller than the SE's 647, it scrolls by 43.
        XCTAssertEqual(home.contentHeight, 690)
    }

    func testTheFirstScreenOnALargePhone() {
        let home = Self.home(Self.proMax)
        XCTAssertEqual(home.gallery, CGRect(x: 0, y: 215, width: 440, height: 294))
        XCTAssertEqual(home.titles[0], CGRect(x: 24, y: 120, width: 392, height: 68))
        XCTAssertEqual(home.toggle, CGRect(x: 80, y: 610, width: 280, height: 48))
        XCTAssertEqual(home.button, CGRect(x: 80, y: 674, width: 280, height: 50))
        XCTAssertEqual(home.note, CGRect(x: 24, y: 732, width: 392, height: 72))
        XCTAssertEqual(home.cloud, CGRect(x: 80, y: 848, width: 280, height: 50))
        XCTAssertEqual(home.contentHeight, 860)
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
        XCTAssertEqual(reserve.art, CGRect(x: 139.5, y: 88, width: 96, height: 96))
        XCTAssertEqual(reserve.title, CGRect(x: 24, y: 208, width: 327, height: 68))
        XCTAssertEqual(reserve.body, CGRect(x: 24, y: 288, width: 327, height: 48))
        XCTAssertEqual(reserve.content, CGRect(x: 24, y: 368, width: 327, height: 118))
        XCTAssertEqual(reserve.actions, [CGRect(x: 24, y: 585, width: 327, height: 50)])
        let waitlisted = Self.waitlisted(Self.se)
        XCTAssertEqual(waitlisted.art, CGRect(x: 139.5, y: 88, width: 96, height: 96))
        XCTAssertEqual(waitlisted.title, CGRect(x: 24, y: 208, width: 327, height: 34))
        XCTAssertEqual(waitlisted.body, CGRect(x: 24, y: 254, width: 327, height: 72))
        XCTAssertEqual(waitlisted.content, CGRect(x: 24, y: 358, width: 327, height: 76))
        XCTAssertEqual(waitlisted.actions, [CGRect(x: 24, y: 585, width: 327, height: 50)])
    }

    func testTheWaitlistStepsOnALargePhone() {
        let reserve = Self.reserve(Self.proMax)
        XCTAssertEqual(reserve.art, CGRect(x: 172, y: 215, width: 96, height: 96))
        XCTAssertEqual(reserve.title, CGRect(x: 24, y: 335, width: 392, height: 34))
        XCTAssertEqual(reserve.content, CGRect(x: 24, y: 461, width: 392, height: 118))
        let waitlisted = Self.waitlisted(Self.proMax)
        XCTAssertEqual(waitlisted.art, CGRect(x: 172, y: 215, width: 96, height: 96))
        XCTAssertEqual(waitlisted.title, CGRect(x: 24, y: 335, width: 392, height: 34))
        XCTAssertEqual(waitlisted.content, CGRect(x: 24, y: 485, width: 392, height: 76))
        XCTAssertEqual(waitlisted.actions, [CGRect(x: 24, y: 856, width: 392, height: 50)])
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
