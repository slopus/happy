import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class OnboardingContextTests: XCTestCase {
    private func object(_ header: String?) throws -> NSDictionary {
        let value = try XCTUnwrap(header)
        XCTAssertFalse(value.contains("="))
        XCTAssertFalse(value.contains("+") || value.contains("/"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(CanonicalBase64URL.decode(value))) as? NSDictionary)
    }

    func testEveryFieldGoesOutInSnakeCase() throws {
        var context = OnboardingContext()
        context.appLanguage = "en"
        context.preferredLanguages = ["en-US", "de-DE"]
        context.locale = "en-US"
        context.region = "US"
        context.timeZone = "America/Los_Angeles"
        context.utcOffsetMinutes = -480
        context.hourCycle = "h12"
        context.firstDayOfWeek = "sunday"
        context.calendar = "gregory"
        context.measurementSystem = "us"
        context.currency = "USD"
        context.store = "testflight"
        context.storeCountry = "US"
        context.osName = "iOS"
        context.osVersion = "26.2.0"
        context.osBuild = "23C55"
        context.deviceModel = "iPhone17,1"
        context.deviceManufacturer = "Apple"
        context.cpuArch = "arm64"
        context.cpuCores = 6
        context.memoryGb = 8
        context.appVersion = "2026.12.6"
        context.appBuild = "412"
        context.screen = "402x874@3"
        context.appearance = "dark"
        context.textScale = 1.12
        let header = try XCTUnwrap(context.header)
        XCTAssertEqual(try object(header), [
            "app_language": "en", "preferred_languages": ["en-US", "de-DE"], "locale": "en-US", "region": "US",
            "time_zone": "America/Los_Angeles", "utc_offset_minutes": -480, "hour_cycle": "h12", "first_day_of_week": "sunday",
            "calendar": "gregory", "measurement_system": "us", "currency": "USD", "store": "testflight", "store_country": "US",
            "os_name": "iOS", "os_version": "26.2.0", "os_build": "23C55", "device_model": "iPhone17,1", "device_manufacturer": "Apple",
            "cpu_arch": "arm64", "cpu_cores": 6, "memory_gb": 8, "app_version": "2026.12.6", "app_build": "412",
            "screen": "402x874@3", "appearance": "dark", "text_scale": 1.12,
        ])
        XCTAssertLessThanOrEqual(try XCTUnwrap(CanonicalBase64URL.decode(header)).count, OnboardingContext.limit)
    }

    func testOnlyWhatIsKnownGoesOutTrimmedAndBounded() throws {
        XCTAssertEqual(try object(OnboardingContext().header), [:])
        var context = OnboardingContext()
        context.appLanguage = "  fr \n"
        context.locale = ""
        context.region = "   "
        context.timeZone = String(repeating: "a", count: 65)
        context.currency = "E\u{7}UR"
        context.deviceModel = String(repeating: "b", count: 64)
        context.preferredLanguages = ["", " ja "] + (1...10).map { "l\($0)" }
        context.utcOffsetMinutes = 900
        context.cpuCores = 0
        context.memoryGb = -1
        context.textScale = .nan
        XCTAssertEqual(try object(context.header), [
            "app_language": "fr", "device_model": String(repeating: "b", count: 64),
            "preferred_languages": ["ja", "l1", "l2", "l3", "l4", "l5", "l6", "l7"],
        ])
    }

    func testTheLocaleIsReadInTheServersTerms() throws {
        let la = try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles"))
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.firstWeekday = 1
        let winter = Date(timeIntervalSince1970: 1_798_000_000) // December 2026
        let us = OnboardingContext.current(locale: Locale(identifier: "en_US"), timeZone: la, calendar: gregorian,
                                           languages: ["en-US", "es-MX"], now: winter)
        XCTAssertEqual(us.locale, "en-US")
        XCTAssertEqual(us.region, "US")
        XCTAssertEqual(us.timeZone, "America/Los_Angeles")
        XCTAssertEqual(us.utcOffsetMinutes, -480)
        XCTAssertEqual(us.hourCycle, "h12")
        XCTAssertEqual(us.firstDayOfWeek, "sunday")
        XCTAssertEqual(us.calendar, "gregory")
        XCTAssertEqual(us.measurementSystem, "us")
        XCTAssertEqual(us.currency, "USD")
        XCTAssertEqual(us.preferredLanguages, ["en-US", "es-MX"])
        XCTAssertNotNil(us.osVersion)
        XCTAssertGreaterThan(us.cpuCores ?? 0, 0)
        XCTAssertGreaterThan(us.memoryGb ?? 0, 0)

        var iso = Calendar(identifier: .iso8601)
        iso.firstWeekday = 2
        let de = OnboardingContext.current(locale: Locale(identifier: "de_DE"), timeZone: try XCTUnwrap(TimeZone(identifier: "Europe/Berlin")),
                                           calendar: iso, languages: ["de-DE"], now: winter)
        XCTAssertEqual(de.locale, "de-DE")
        XCTAssertEqual(de.utcOffsetMinutes, 60)
        XCTAssertEqual(de.hourCycle, "h23")
        XCTAssertEqual(de.firstDayOfWeek, "monday")
        XCTAssertEqual(de.calendar, "iso8601")
        XCTAssertEqual(de.measurementSystem, "metric")
        XCTAssertEqual(de.currency, "EUR")
        XCTAssertEqual(Locale(identifier: "en_GB").measurementSystem, .uk)
        XCTAssertEqual(OnboardingContext.weekday(7), "saturday")
        XCTAssertNil(OnboardingContext.weekday(0))
    }

    func testTheDisplayIsPortraitPointsAndARoundedTextScale() {
        let display = OnboardingContext.Display(width: 874, height: 402, scale: 3, dark: false, textScale: 19.0 / 17.0)
        XCTAssertEqual(display.screen, "402x874@3")
        XCTAssertEqual(display.appearance, "light")
        XCTAssertEqual(display.textScale, 1.12)
        let odd = OnboardingContext.Display(width: 320.5, height: 0, scale: 2, dark: true, textScale: 1)
        XCTAssertNil(odd.screen)
        XCTAssertEqual(odd.appearance, "dark")
        XCTAssertEqual(odd.textScale, 1)
        XCTAssertEqual(OnboardingContext.Display(width: 1024, height: 1366, scale: 2, dark: true, textScale: 1).screen, "1024x1366@2")
    }

    func testStorefrontCountriesBecomeAlpha2() {
        XCTAssertEqual(OnboardingContext.alpha2("USA"), "US")
        XCTAssertEqual(OnboardingContext.alpha2("gbr"), "GB")
        XCTAssertEqual(OnboardingContext.alpha2("DEU"), "DE")
        XCTAssertEqual(OnboardingContext.alpha2("CHE"), "CH")
        XCTAssertEqual(OnboardingContext.alpha2("KOR"), "KR")
        XCTAssertEqual(OnboardingContext.alpha2("XKS"), "XK")
        XCTAssertNil(OnboardingContext.alpha2("ZZZ"))
        XCTAssertNil(OnboardingContext.alpha2("US"))
        let table = OnboardingContext.countries
        XCTAssertEqual(table.count, 249 + 2)
        XCTAssertEqual(Set(table.values).count, 249 + 1)
        let regions = Set(Locale.Region.isoRegions.map(\.identifier))
        XCTAssertEqual(Set(table.values).subtracting(regions).subtracting(["XK"]), [])
        for (alpha3, alpha2) in table {
            XCTAssertTrue(alpha3.count == 3 && alpha3.allSatisfy { $0.isASCII && $0.isUppercase }, alpha3)
            XCTAssertTrue(alpha2.count == 2 && alpha2.allSatisfy { $0.isASCII && $0.isUppercase }, alpha2)
        }
    }

    // MARK: The account API

    private actor API: HTTPTransport {
        private(set) var requests: [HTTPRequest] = []
        let reply: Data

        init(reply: Data) { self.reply = reply }

        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            requests.append(request)
            return HTTPResponse(status: 200, body: reply)
        }
    }

    func testEveryReadOfTheChatCarriesTheContextAndAnswersDoNot() async throws {
        let read = #"{"status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"server":{"id":"s1","name":"sam","url":"","role":"owner"},"cursor":"1"}"#
        let api = API(reply: Data(read.utf8))
        let account = CloudAccount.preview(token: "account", http: api)
        _ = try await account.onboardingChat("s1", after: nil, wait: 0)
        _ = try await account.onboardingChat("s1", after: "1", wait: 25)
        _ = try await account.sendOnboardingChat("s1", replyTo: "12", reply: .text("Hi"))
        let requests = await api.requests
        XCTAssertEqual(requests.map(\.method), ["GET", "GET", "POST"])
        for request in requests.prefix(2) {
            let sent = try object(request.headers["Happy-Onboarding-Context"])
            XCTAssertNotNil(sent["time_zone"])
            XCTAssertNotNil(sent["os_version"])
            XCTAssertEqual(request.headers["Authorization"], "Bearer account")
            XCTAssertEqual(request.headers["Accept"], "application/json")
        }
        XCTAssertNil(requests.last?.headers["Happy-Onboarding-Context"])
    }
}
