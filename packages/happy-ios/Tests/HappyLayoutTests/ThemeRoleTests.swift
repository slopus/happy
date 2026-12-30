import Foundation
import HappyLayout
import XCTest

/// Happy Theme v1's roles and how a token resolves under a custom theme.
final class ThemeRoleTests: XCTestCase {
    private static let package = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func contract() throws -> Data {
        try Data(contentsOf: Self.package.appendingPathComponent("happy-theme-v1.json"))
    }

    /// The enum is the contract's role list, in its order.
    func testRolesAreTheContractsRoles() throws {
        let object = try JSONSerialization.jsonObject(with: try contract()) as? [String: Any]
        let roles = (object?["roles"] as? [[String: Any]] ?? []).compactMap { $0["role"] as? String }
        XCTAssertEqual(roles.count, 144)
        XCTAssertEqual(ThemeRole.allCases.map(\.rawValue), roles)
    }

    func testThemeHex() {
        XCTAssertEqual(RGBA(themeHex: "#fff"), .white)
        XCTAssertEqual(RGBA(themeHex: "#FFFFFF"), .white)
        XCTAssertEqual(RGBA(themeHex: "#0008")?.alpha ?? 0, 136.0 / 255, accuracy: 0.0001)
        XCTAssertEqual(RGBA(themeHex: "#00000080")?.alpha ?? 0, 128.0 / 255, accuracy: 0.0001)
        XCTAssertNil(RGBA(themeHex: "ffffff"), "the # is required")
        XCTAssertNil(RGBA(themeHex: "#12345"))
        XCTAssertNil(RGBA(themeHex: "#ggg"))
        XCTAssertNil(RGBA(themeHex: "#+12345"))
        XCTAssertEqual(RGBA(themeHex: "#1D2021")?.hexString, "#1d2021")
        XCTAssertEqual(RGBA(themeHex: "#00000014")?.hexString, "#00000014")
    }

    func testThemeIDs() {
        XCTAssertTrue(CustomTheme.validID("gruvbox-dark"))
        XCTAssertTrue(CustomTheme.validID("a"))
        XCTAssertTrue(CustomTheme.validID(String(repeating: "a", count: 40)))
        XCTAssertFalse(CustomTheme.validID(String(repeating: "a", count: 41)))
        XCTAssertFalse(CustomTheme.validID("-dark"))
        XCTAssertFalse(CustomTheme.validID("Dark"))
        XCTAssertFalse(CustomTheme.validID(""))
        XCTAssertFalse(CustomTheme.validID("a_b"))
    }

    func testAnOverriddenRoleTakesTheThemesColor() {
        let sand = RGBA(hex: "#ebdbb2")!
        let theme = CustomTheme(id: "gruvbox-dark", name: "Gruvbox Dark", base: .dark, colors: [.text: sand])
        XCTAssertEqual(Palette.text.resolve(dark: true, theme: theme), sand)
        XCTAssertEqual(Palette.rowTextActive.resolve(dark: true, theme: theme), sand, "every token of the role")
    }

    func testARoleLeftOutTakesTheTokensOwnValueForTheBase() {
        let dark = CustomTheme(id: "d", name: "D", base: .dark, colors: [.text: .white])
        let light = CustomTheme(id: "l", name: "L", base: .light, colors: [.text: .white])
        XCTAssertEqual(Palette.surface.resolve(dark: false, theme: dark), Palette.surface.dark, "the base, not the traits")
        XCTAssertEqual(Palette.surface.resolve(dark: true, theme: light), Palette.surface.light)
    }

    func testATokenWithNoRoleNeverChanges() {
        let theme = CustomTheme(id: "t", name: "T", base: .dark, colors: Dictionary(uniqueKeysWithValues: ThemeRole.allCases.map { ($0, RGBA.white) }))
        XCTAssertNil(Palette.viewerGround.role)
        XCTAssertNil(Palette.settingsTileBlue.role)
        XCTAssertEqual(Palette.viewerGround.resolve(dark: true, theme: theme), Palette.viewerGround.dark)
        XCTAssertEqual(Palette.settingsTileBlue.resolve(dark: true, theme: theme), Palette.settingsTileBlue.dark)
    }

    private func theme(_ base: ThemeBase, _ colors: [ThemeRole: String]) -> CustomTheme {
        CustomTheme(id: "t", name: "T", base: base, colors: colors.mapValues { RGBA(hex: $0)! })
    }

    /// A theme made before the bubbles had roles: they follow its surfaces.
    func testBubbleRolesLeftOutFollowTheThemesSurfaces() {
        let light = theme(.light, [.surface: "#fff0f5", .surfaceHighest: "#ffd0e0", .grouppedBackground: "#ffe0ea"])
        XCTAssertEqual(Palette.otherBubble.resolve(dark: false, theme: light).hexString, "#fff0f5")
        XCTAssertEqual(Palette.agentBubble.resolve(dark: false, theme: light).hexString, "#fff0f5")
        XCTAssertEqual(Palette.channelGround.resolve(dark: false, theme: light).hexString, "#ffe0ea")
        let dark = theme(.dark, [.surface: "#200010", .surfaceHighest: "#400020"])
        XCTAssertEqual(Palette.otherBubble.resolve(dark: true, theme: dark).hexString, "#400020")
        XCTAssertEqual(Palette.otherBubble.resolve(dark: true, theme: theme(.dark, [.surface: "#200010"])).hexString, "#200010")
        XCTAssertEqual(Palette.otherBubble.resolve(dark: true, theme: theme(.dark, [:])), Palette.otherBubble.dark)
        XCTAssertNil(theme(.dark, [.text: "#ffffff"]).wallpaper, "the built-in tile stays")
        let told = theme(.light, [.surface: "#fff0f5", .incomingMessageBackground: "#eeeeee"])
        XCTAssertEqual(Palette.agentBubble.resolve(dark: false, theme: told).hexString, "#eeeeee", "an agent's follows other people's")
    }

    func testASelectedRowLeftOutIsTintedFromTheThemesGround() {
        let pink = theme(.light, [.grouppedBackground: "#fbe9ef", .surface: "#fff7fa", .text: "#3a1f2a"])
        XCTAssertEqual(Palette.rowSelected.resolve(dark: false, theme: pink).hexString, "#f1d5de")
        XCTAssertEqual(Palette.surfacePressed.resolve(dark: false, theme: pink).hexString, "#f5dde5")
        XCTAssertEqual(Palette.rowSelected.resolve(dark: false, theme: theme(.light, [.text: "#3a1f2a"])), Palette.rowSelected.light)
        XCTAssertEqual(Palette.rowSelected.resolve(dark: false, theme: theme(.light, [.grouppedBackground: "#fbe9ef", .surfaceSelected: "#ffc0d8"])).hexString, "#ffc0d8")
    }

    func testGroundsLeftOutAreTintedFromTheThemes() {
        let amber = theme(.dark, [.grouppedBackground: "#16130c", .surface: "#211c12", .text: "#f3e9d6"])
        XCTAssertEqual(Palette.inputBackground.resolve(dark: true, theme: amber).hexString, "#302a20")
        XCTAssertEqual(Palette.surfaceHigh.resolve(dark: true, theme: amber).hexString, "#19150e")
        XCTAssertEqual(Palette.headerBackground.resolve(dark: true, theme: amber).hexString, "#211c12")
        XCTAssertEqual(Palette.inputText.resolve(dark: true, theme: amber).hexString, "#f3e9d6")
        XCTAssertEqual(Palette.background.resolve(dark: true, theme: theme(.dark, [.surface: "#211c12"])).hexString, "#1e1910")
        XCTAssertEqual(Palette.inputBackground.resolve(dark: true, theme: theme(.dark, [.text: "#f3e9d6"])), Palette.inputBackground.dark)
    }

    func testTheOwnBubbleStaysBlueUntilAThemeRecoloursIt() {
        let plain = theme(.light, [.surface: "#fff0f5"])
        XCTAssertEqual(Palette.ownBubble.resolve(dark: false, theme: plain).hexString, "#006ee6")
        XCTAssertEqual(Palette.ownBubbleInk.resolve(dark: false, theme: plain), .white)
        XCTAssertEqual(Palette.ownBubbleInk.resolve(dark: false, theme: theme(.light, [.userMessageBackground: "#7a0040"])), .white)
        let amber = theme(.dark, [.userMessageBackground: "#fdaa03"])
        XCTAssertEqual(Palette.ownBubble.resolve(dark: false, theme: amber).hexString, "#fdaa03")
        XCTAssertEqual(Palette.ownBubbleInk.resolve(dark: false, theme: amber), .black, "never white left on a light bubble")
        XCTAssertEqual(Palette.ownBubbleQuiet.resolve(dark: false, theme: amber).alpha, 0.75, accuracy: 0.001)
    }

    func testComposeTakesItsRolesElseTheMainButtons() {
        let button = theme(.light, [.buttonPrimaryBackground: "#aa0055", .buttonPrimaryTint: "#ffeeff"])
        XCTAssertEqual(Palette.composeFill.resolve(dark: false, theme: button).hexString, "#aa0055")
        XCTAssertEqual(Palette.composeInk.resolve(dark: false, theme: button).hexString, "#ffeeff")
        let own = theme(.light, [.buttonPrimaryBackground: "#aa0055", .buttonPrimaryTint: "#000000", .fabBackground: "#0055aa"])
        XCTAssertEqual(Palette.composeFill.resolve(dark: false, theme: own).hexString, "#0055aa")
        XCTAssertEqual(Palette.composeInk.resolve(dark: false, theme: own), .white)
    }

    /// Gen UI's main button is the app's own; a theme that sets one half of
    /// the pair gets black or white for the other, never one that vanishes.
    func testGenUIsMainButtonReadsUnderAnyTheme() {
        func pair(_ dark: Bool, _ theme: CustomTheme?) -> [String] {
            [Palette.genuiPrimary, Palette.genuiPrimaryInk].map { $0.resolve(dark: dark, theme: theme).hexString }
        }
        XCTAssertEqual(pair(false, nil), ["#000000", "#ffffff"])
        XCTAssertEqual(pair(true, nil), ["#f5f5f5", "#111111"])
        for base in [ThemeBase.light, .dark] {
            let dark = base == .dark
            XCTAssertEqual(pair(dark, theme(base, [.surface: "#211c12"])), pair(dark, nil), "a theme that says nothing of it")
            XCTAssertEqual(pair(dark, theme(base, [.buttonPrimaryBackground: "#fabd2f", .buttonPrimaryTint: "#1d2021"])), ["#fabd2f", "#1d2021"])
            for color in ["#000000", "#ffffff", "#4b2e83", "#ffd0e0", "#777777", "#fabd2f"] {
                for role in [ThemeRole.buttonPrimaryBackground, .buttonPrimaryTint] {
                    let half = theme(base, [role: color])
                    let (fill, ink) = (Palette.genuiPrimary.resolve(dark: dark, theme: half), Palette.genuiPrimaryInk.resolve(dark: dark, theme: half))
                    XCTAssertGreaterThanOrEqual(fill.contrast(with: ink), 4.5, "\(base) \(role) \(color)")
                }
            }
        }
    }

    func testNamesReadOnARecolouredBubble() {
        let mint = theme(.dark, [.text: "#ffffff", .agentMessageText: "#ffffff", .surfaceHighest: "#146656"])
        for name in Palette.personNames + [Palette.agentName] {
            XCTAssertLessThan(name.dark.contrast(with: RGBA(hex: "#146656")!), 4.5)
            XCTAssertGreaterThanOrEqual(name.resolve(dark: true, theme: mint).contrast(with: RGBA(hex: "#146656")!), 4.5)
        }
        XCTAssertEqual(Palette.personNames[0].resolve(dark: true, theme: theme(.dark, [.text: "#eeeeee"])), Palette.personNames[0].dark)
    }

    func testWithoutAThemeTheTokenFollowsTheAppearance() {
        XCTAssertEqual(Palette.text.resolve(dark: false, theme: nil), Palette.text.light)
        XCTAssertEqual(Palette.text.resolve(dark: true, theme: nil), Palette.text.dark)
    }

    func testApplyingFoldsTheThemeIntoBothValues() {
        let red = RGBA(hex: "#ff0000")!
        let theme = CustomTheme(id: "t", name: "T", base: .light, colors: [.surface: red])
        XCTAssertEqual(Palette.surface.applying(theme), ColorToken(light: red, dark: red))
        XCTAssertEqual(Palette.text.applying(theme), Palette.text)
        XCTAssertEqual(Palette.surface.applying(nil), Palette.surface)
    }
}

/// `theme-map.ios.json`, which the theme preview harness reads.
final class ThemeMapTests: XCTestCase {
    private static let package = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    /// Every token a table tags with a role is in `ThemeTokens.all`, once.
    func testTheRegistryListsEveryTokenWithARole() throws {
        let sources = Self.package.appendingPathComponent("Sources/HappyLayout")
        let tag = try NSRegularExpression(pattern: #"role: \.[A-Za-z0-9]+"#)
        var tagged = 0
        let files = FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL } ?? []
        for file in files where file.pathExtension == "swift" && !file.path.contains("/Theme/") {
            let text = try String(contentsOf: file, encoding: .utf8)
            tagged += tag.numberOfMatches(in: text, range: NSRange(text.startIndex..., in: text))
        }
        XCTAssertEqual(ThemeTokens.all.count, tagged, "a token tagged with a role is missing from ThemeTokens.all, or one listed lost its role")
        XCTAssertEqual(Set(ThemeTokens.all.map(\.name)).count, ThemeTokens.all.count)
        for entry in ThemeTokens.all { XCTAssertNotNil(entry.token.role, entry.name) }
    }

    /// The checked-in map is what the tokens make. Run with
    /// `HAPPY_WRITE_THEME_MAP=1` to write it again after changing a token.
    func testTheMapIsCurrent() throws {
        let contract = try Data(contentsOf: Self.package.appendingPathComponent("happy-theme-v1.json"))
        let map = ThemeMap.export(defaults: try ThemeMap.defaults(contract: contract))
        let file = Self.package.appendingPathComponent("theme-map.ios.json")
        if ProcessInfo.processInfo.environment["HAPPY_WRITE_THEME_MAP"] == "1" {
            try map.write(to: file, atomically: true, encoding: .utf8)
        }
        let kept = try? String(contentsOf: file, encoding: .utf8)
        XCTAssertEqual(kept, map, "theme-map.ios.json is stale: run the test with HAPPY_WRITE_THEME_MAP=1")
        let parsed = try JSONSerialization.jsonObject(with: Data(map.utf8)) as? [String: Any]
        XCTAssertEqual(parsed?["platform"] as? String, "ios")
        XCTAssertEqual((parsed?["roles"] as? [String: Any])?.count, 144)
    }
}
