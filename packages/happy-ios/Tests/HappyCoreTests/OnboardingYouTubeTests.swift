import Foundation
import XCTest
@testable import HappyCore

/// The one YouTube parser (onboarding-chat-v2-spec.md §6): which video
/// addresses are YouTube's, which video, and where it starts. The same
/// rules as Android's and Desktop's.
final class OnboardingYouTubeTests: XCTestCase {
    private let id = "dQw4w9WgXcQ"

    private func link(_ text: String) -> OnboardingYouTube.Link? {
        OnboardingYouTube.link(URL(string: text)!)
    }

    private func video(_ id: String, _ start: Int? = nil) -> OnboardingYouTube.Link {
        .video(OnboardingYouTube(id: id, start: start)!)
    }

    // MARK: Shapes

    func testEveryShapeOfAVideosAddress() {
        for text in [
            "https://youtube.com/watch?v=\(id)",
            "https://www.youtube.com/watch?v=\(id)",
            "https://m.youtube.com/watch?v=\(id)",
            "https://music.youtube.com/watch?v=\(id)",
            "https://www.youtube.com/watch?feature=share&v=\(id)&list=PL0123456789",
            "https://www.youtube.com/watch/?v=\(id)",
            "https://www.youtube.com/shorts/\(id)",
            "https://www.youtube.com/shorts/\(id)/",
            "https://www.youtube.com/embed/\(id)",
            "https://www.youtube.com/live/\(id)",
            "https://www.youtube.com/live/\(id)?si=abc",
            "https://youtu.be/\(id)",
            "https://youtu.be/\(id)/",
            "https://www.youtu.be/\(id)?si=abc",
            "https://youtube-nocookie.com/embed/\(id)",
            "https://www.youtube-nocookie.com/embed/\(id)?rel=0",
        ] {
            XCTAssertEqual(link(text), video(id), text)
        }
    }

    func testTheHostInAnyCaseAndPort443() {
        XCTAssertEqual(link("https://WWW.YouTube.COM/watch?v=\(id)"), video(id))
        XCTAssertEqual(link("https://YOUTU.BE/\(id)"), video(id))
        XCTAssertEqual(link("https://www.youtube.com:443/watch?v=\(id)"), video(id))
        XCTAssertEqual(link("https://youtu.be:443/\(id)"), video(id))
        XCTAssertNil(link("https://www.youtube.com:8443/watch?v=\(id)"))
        XCTAssertNil(link("https://youtu.be:80/\(id)"))
    }

    func testTheIDIsCaseSensitiveAndElevenURLSafeCharacters() {
        XCTAssertEqual(link("https://youtu.be/aqz-KE-bpKQ"), video("aqz-KE-bpKQ"))
        XCTAssertEqual(link("https://youtu.be/_-09azAZ_-0"), video("_-09azAZ_-0"))
        XCTAssertNotEqual(link("https://youtu.be/AQZ-KE-BPKQ"), video("aqz-KE-bpKQ"))
        XCTAssertEqual(link("https://youtu.be/\(id)x"), .page, "twelve")
        XCTAssertEqual(link("https://youtu.be/dQw4w9WgXc"), .page, "ten")
        XCTAssertEqual(link("https://www.youtube.com/watch?v=dQw4w9WgX%3D"), .page)
        XCTAssertEqual(link("https://www.youtube.com/watch?v=dQw4w9WgX.c"), .page)
        XCTAssertEqual(link("https://youtu.be/dQw4w9WgX%2Fc"), .page)
    }

    // MARK: Start

    func testTheStartFromTOrStartInTheQueryOrTheFragment() {
        XCTAssertEqual(link("https://youtu.be/\(id)?t=90"), video(id, 90))
        XCTAssertEqual(link("https://www.youtube.com/watch?v=\(id)&t=90s"), video(id, 90))
        XCTAssertEqual(link("https://www.youtube.com/watch?v=\(id)&t=1m30s"), video(id, 90))
        XCTAssertEqual(link("https://www.youtube.com/watch?v=\(id)&t=1h2m3s"), video(id, 3723))
        XCTAssertEqual(link("https://www.youtube.com/embed/\(id)?start=42"), video(id, 42))
        XCTAssertEqual(link("https://www.youtube.com/watch?v=\(id)#t=1m"), video(id, 60))
        XCTAssertEqual(link("https://youtu.be/\(id)#start=5"), video(id, 5))
        XCTAssertEqual(link("https://www.youtube.com/watch?v=\(id)#foo=1&t=2h"), video(id, 7200))
    }

    func testAZeroOrUnreadableStartIsTheBeginning() {
        for start in ["0", "0s", "0m0s", "", "abc", "-5", "1.5", "1m30", "30s1m", "1h1h", "1x", "s", "12345678h", "99999999999999999999"] {
            XCTAssertEqual(link("https://youtu.be/\(id)?t=\(start)"), video(id), start)
        }
        // An unreadable one in the query doesn't hide a good one in the fragment.
        XCTAssertEqual(link("https://youtu.be/\(id)?t=soon#t=10"), video(id, 10))
    }

    func testStartFormats() {
        XCTAssertEqual(OnboardingYouTube.seconds("90"), 90)
        XCTAssertEqual(OnboardingYouTube.seconds("90s"), 90)
        XCTAssertEqual(OnboardingYouTube.seconds("1m30s"), 90)
        XCTAssertEqual(OnboardingYouTube.seconds("1h2m3s"), 3723)
        XCTAssertEqual(OnboardingYouTube.seconds("2h"), 7200)
        XCTAssertEqual(OnboardingYouTube.seconds("1h30s"), 3630)
        XCTAssertEqual(OnboardingYouTube.seconds("0"), nil)
        XCTAssertEqual(OnboardingYouTube.seconds("m"), nil)
        XCTAssertEqual(OnboardingYouTube.seconds("1s2m"), nil)
        XCTAssertEqual(OnboardingYouTube.seconds("1m30"), nil)
    }

    // MARK: Not a video

    func testYouTubesPagesWithoutAVideoAreLinks() {
        for text in [
            "https://www.youtube.com/",
            "https://www.youtube.com/@BlenderOfficial",
            "https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg",
            "https://www.youtube.com/playlist?list=PL0123456789",
            "https://www.youtube.com/watch?list=PL0123456789",
            "https://www.youtube.com/watch",
            "https://www.youtube.com/shorts/",
            "https://www.youtube.com/shorts/\(id)/extra",
            "https://www.youtube.com/v/\(id)",
            "https://youtu.be/",
            "https://youtu.be/\(id)/extra",
            "https://www.youtube-nocookie.com/",
        ] {
            XCTAssertEqual(link(text), .page, text)
        }
    }

    func testLookalikesAreNotYouTube() {
        for text in [
            "https://youtube.com@evil.example/watch?v=\(id)",
            "https://www.youtube.com@evil.example/watch?v=\(id)",
            "https://youtu.be@evil.example/\(id)",
            "https://notyoutube.com/watch?v=\(id)",
            "https://youtube.com.evil.example/watch?v=\(id)",
            "https://evil-youtube.com/watch?v=\(id)",
            "https://www.youtube.co/watch?v=\(id)",
            "https://youtube.co.uk/watch?v=\(id)",
            "https://gaming.youtube.com/watch?v=\(id)",
            "https://www.m.youtube.com/watch?v=\(id)",
            "https://youtu.be.evil.example/\(id)",
            "https://xn--youtub-5ua.com/watch?v=\(id)",
            "https://youtube.com./watch?v=\(id)",
            "http://www.youtube.com/watch?v=\(id)",
            "http://youtu.be/\(id)",
            "ftp://youtu.be/\(id)",
        ] {
            XCTAssertNil(link(text), text)
        }
        // What comes before an @ is no host: this one is YouTube's.
        XCTAssertEqual(link("https://evil.example@youtu.be/\(id)"), video(id))
    }
}
