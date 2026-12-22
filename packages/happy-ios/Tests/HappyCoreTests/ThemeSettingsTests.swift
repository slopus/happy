import HappyCore
import HappyLayout
import HappyWire
import XCTest

/// Happy Theme v1's settings as the phone reads them: the library, parsed
/// tolerantly, and resolution at every level, most specific first.
final class ThemeSettingsTests: XCTestCase {
    private let me = "i-3f0c1a2b-device"

    private func theme(_ id: String, base: String = "dark", colors: [String: JSONValue] = [:]) -> JSONValue {
        .object(["id": .string(id), "name": .string(id.capitalized), "base": .string(base), "colors": .object(colors)])
    }

    private func library(_ themes: JSONValue...) -> JSONValue {
        .object(["version": .number(1), "themes": .array(themes)])
    }

    private func overrides(platforms: [String: String] = [:], devices: [String: String] = [:]) -> JSONValue {
        .object([
            "version": .number(1),
            "platforms": .object(platforms.mapValues(JSONValue.string)),
            "devices": .object(devices.mapValues(JSONValue.string)),
        ])
    }

    private func settings(theme: String? = nil, themes: JSONValue? = nil, overrides: JSONValue? = nil) -> ThemeSettings {
        var values: [String: JSONValue] = [:]
        values["ui.theme"] = theme.map(JSONValue.string)
        values["ui.themes"] = themes
        values["ui.theme.overrides"] = overrides
        return ThemeSettings(values)
    }

    // MARK: Parsing

    func testChoices() {
        XCTAssertEqual(ThemeChoice("system"), .system)
        XCTAssertEqual(ThemeChoice("light"), .light)
        XCTAssertEqual(ThemeChoice("dark"), .dark)
        XCTAssertEqual(ThemeChoice("custom:gruvbox-dark"), .custom("gruvbox-dark"))
        XCTAssertNil(ThemeChoice("custom:"))
        XCTAssertNil(ThemeChoice("custom:Bad_ID"))
        XCTAssertNil(ThemeChoice("midnight"))
        XCTAssertNil(ThemeChoice("Dark"))
        XCTAssertEqual(ThemeChoice.custom("paper").rawValue, "custom:paper")
    }

    func testTheContractsExampleTheme() {
        let read = settings(themes: library(theme("gruvbox-dark", colors: [
            "groupped-background": .string("#1d2021"), "surface": .string("#282828"), "text": .string("#ebdbb2"),
            "text-secondary": .string("#a89984"), "text-link": .string("#d79921"),
        ]))).library
        XCTAssertEqual(read.count, 1)
        XCTAssertEqual(read.first?.id, "gruvbox-dark")
        XCTAssertEqual(read.first?.base, .dark)
        XCTAssertEqual(read.first?.colors[.grouppedBackground], RGBA(hex: "#1d2021"))
        XCTAssertEqual(read.first?.colors[.textLink], RGBA(hex: "#d79921"))
        XCTAssertEqual(read.first?.colors.count, 5)
    }

    /// An unknown role or a bad colour is dropped on its own; the rest stays.
    func testUnknownRolesAndBadColorsAreIgnoredOneByOne() {
        let read = settings(themes: library(theme("t", colors: [
            "text": .string("#ABC"), "surface": .string("#12345678"), "future-role": .string("#ffffff"),
            "divider": .string("red"), "permission-allow": .string("#00ff00"), "success": .number(1), "warning": .string("#abcd"),
        ]))).library.first
        XCTAssertEqual(read?.colors[.text], RGBA(hex: "#aabbcc"))
        XCTAssertEqual(read?.colors[.surface], RGBA(hex: "#12345678"))
        XCTAssertNotNil(read?.colors[.warning])
        XCTAssertNil(read?.colors[.divider])
        XCTAssertNil(read?.colors[.success])
        XCTAssertEqual(read?.colors.count, 3)
    }

    /// A theme with a bad id or base is skipped; one with no colours is fine.
    func testThemesWithABadIDOrBaseAreSkipped() {
        let read = settings(themes: library(
            theme("Bad ID"), theme("midnight", base: "midnight"), .string("nonsense"),
            .object(["id": .string("noname"), "base": .string("light")]), theme("ok", base: "light"), theme("ok", base: "dark")
        )).library
        XCTAssertEqual(read.map(\.id), ["noname", "ok"])
        XCTAssertEqual(read.first?.name, "noname", "a theme without a name shows its id")
        XCTAssertEqual(read.last?.base, .light, "the first of two with one id")
        XCTAssertEqual(settings(themes: .string("garbage")).library, [])
        XCTAssertEqual(settings().library, [])
    }

    func testTheCacheRoundTrips() {
        let theme = CustomTheme(id: "paper", name: "Paper", base: .light, colors: [.surface: RGBA(hex: "#fdf6e3")!, .shadowColor: RGBA(hex: "#0000001a")!])
        XCTAssertEqual(ThemeSettings.theme(ThemeSettings.json(theme)), theme)
    }

    // MARK: Resolution, every level

    func testNothingSetIsTheSystems() {
        XCTAssertEqual(settings().resolve(device: me), .init(choice: .system, level: .fallback))
    }

    func testTheDefault() {
        XCTAssertEqual(settings(theme: "dark").resolve(device: me), .init(choice: .dark, level: .default))
        let paper = settings(theme: "custom:paper", themes: library(theme("paper", base: "light")))
        XCTAssertEqual(paper.resolve(device: me).choice, .custom("paper"))
        XCTAssertEqual(paper.resolve(device: me).level, .default)
        XCTAssertEqual(paper.resolve(device: me).theme?.base, .light)
    }

    func testMobileOverridesTheDefault() {
        let read = settings(theme: "light", overrides: overrides(platforms: ["mobile": "dark", "desktop": "system", "android": "light"]))
        XCTAssertEqual(read.resolve(device: me), .init(choice: .dark, level: .mobile))
    }

    func testIOSOverridesMobile() {
        let read = settings(theme: "light", themes: library(theme("paper", base: "light")),
                            overrides: overrides(platforms: ["mobile": "dark", "ios": "custom:paper"]))
        XCTAssertEqual(read.resolve(device: me).choice, .custom("paper"))
        XCTAssertEqual(read.resolve(device: me).level, .platform)
    }

    func testThisDevicesEntryOverridesEverything() {
        let read = settings(theme: "light", overrides: overrides(platforms: ["mobile": "dark", "ios": "light"], devices: [me: "system", "i-other": "dark"]))
        XCTAssertEqual(read.resolve(device: me), .init(choice: .system, level: .device))
        XCTAssertEqual(read.resolve(device: "i-another"), .init(choice: .light, level: .platform), "another device's entry is not ours")
        XCTAssertEqual(read.resolve(device: nil), .init(choice: .light, level: .platform), "no install id: no device level")
    }

    /// A level that is invalid or names a theme the library lacks is passed over.
    func testInvalidOrMissingLevelsAreSkipped() {
        let read = settings(theme: "custom:gone", themes: library(theme("paper", base: "light")),
                            overrides: overrides(platforms: ["mobile": "custom:paper", "ios": "midnight"], devices: [me: "custom:deleted"]))
        XCTAssertEqual(read.resolve(device: me).choice, .custom("paper"))
        XCTAssertEqual(read.resolve(device: me).level, .mobile)
        let none = settings(theme: "custom:gone", overrides: overrides(platforms: ["ios": "custom:x"], devices: [me: "neon"]))
        XCTAssertEqual(none.resolve(device: me), .init(choice: .system, level: .fallback))
        let garbage = ThemeSettings(["ui.theme": .number(3), "ui.theme.overrides": .string("x")])
        XCTAssertEqual(garbage.resolve(device: me), .init(choice: .system, level: .fallback))
        let badSections = ThemeSettings(["ui.theme": .string("dark"), "ui.theme.overrides": .object(["platforms": .array([]), "devices": .string("x")])])
        XCTAssertEqual(badSections.resolve(device: me), .init(choice: .dark, level: .default))
    }

    // MARK: Writing

    func testPickingWritesTheLevelThatDecides() {
        let plain = settings(theme: "light")
        XCTAssertEqual(plain.choosing(.dark, device: me, onlyThisDevice: false), .init(key: "ui.theme", value: .string("dark")))
        XCTAssertEqual(settings().choosing(.dark, device: me, onlyThisDevice: false).key, "ui.theme")

        let mobile = settings(theme: "light", overrides: overrides(platforms: ["mobile": "dark", "desktop": "light"]))
        let write = mobile.choosing(.system, device: me, onlyThisDevice: false)
        XCTAssertEqual(write.key, "ui.theme.overrides")
        XCTAssertEqual(write.value["platforms"]?["mobile"], .string("system"))
        XCTAssertEqual(write.value["platforms"]?["desktop"], .string("light"), "other entries stay")

        let ios = settings(overrides: overrides(platforms: ["mobile": "dark", "ios": "light"]))
        XCTAssertEqual(ios.choosing(.dark, device: me, onlyThisDevice: false).value["platforms"]?["ios"], .string("dark"))

        let own = settings(theme: "light", overrides: overrides(devices: [me: "dark", "i-other": "light"]))
        let mine = own.choosing(.light, device: me, onlyThisDevice: false)
        XCTAssertEqual(mine.value["devices"]?[me], .string("light"))
        XCTAssertEqual(mine.value["devices"]?["i-other"], .string("light"))
    }

    func testOnlyThisDevice() {
        let read = settings(theme: "custom:paper", themes: library(theme("paper", base: "light")), overrides: overrides(platforms: ["desktop": "dark"]))
        let on = read.onlyThisDevice(true, device: me)
        XCTAssertEqual(on.key, "ui.theme.overrides")
        XCTAssertEqual(on.value["devices"]?[me], .string("custom:paper"), "keeps what it shows now")
        XCTAssertEqual(on.value["platforms"]?["desktop"], .string("dark"))
        XCTAssertEqual(on.value["version"], .number(1))
        XCTAssertEqual(read.choosing(.dark, device: me, onlyThisDevice: true).value["devices"]?[me], .string("dark"))

        let own = settings(theme: "light", overrides: overrides(devices: [me: "dark"]))
        let off = own.onlyThisDevice(false, device: me)
        XCTAssertNil(off.value["devices"]?[me])
        XCTAssertEqual(ThemeSettings(["ui.theme": .string("light"), "ui.theme.overrides": off.value]).resolve(device: me).level, .default)
    }

    func testChangedLooksOnlyAtThemeKeys() {
        XCTAssertFalse(ThemeSettings.changed(["a": .bool(true), "ui.theme": .string("dark")], ["a": .bool(false), "ui.theme": .string("dark")]))
        XCTAssertTrue(ThemeSettings.changed(["ui.theme": .string("dark")], ["ui.theme": .string("light")]))
        XCTAssertTrue(ThemeSettings.changed([:], ["ui.theme.overrides": .object([:])]))
    }
}
