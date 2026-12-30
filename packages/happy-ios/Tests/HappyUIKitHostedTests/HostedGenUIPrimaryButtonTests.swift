#if canImport(UIKit)
@testable import HappyCore
import HappyDrawing
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// Gen UI's main button as its pixels are: its fill apart from the card, its
/// label readable on it, in light, dark and a person's own theme, in every
/// state it has.
@MainActor
final class HostedGenUIPrimaryButtonTests: XCTestCase {
    private var window: UIWindow!
    private let block = GenUIBlockView()

    override func setUp() async throws {
        let screen = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: screen)
        screen.view.addSubview(block)
    }

    override func tearDown() async throws {
        ActiveTheme.current = nil
        window.isHidden = true
    }

    /// One button filling a card, on the card's own ground.
    private func show(_ props: String = "", dark: Bool, theme: CustomTheme? = nil, runs: GenUIRuns = .reporting, icon: Bool = true) async throws {
        ActiveTheme.current = theme
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        window.traitOverrides[ThemeTrait.self] = theme
        window.rootViewController?.view.backgroundColor = UIColor(Palette.cardFill)
        let json = #"{"genuiRender":1,"root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["b"]},"b":{"type":"button","props":{"label":"MMMMMMMM","action":{"type":"message","text":"go"}\#(icon ? #","icon":"check""# : "")\#(props)}}}}"#
        let planner = GenUIPlanner(document: try XCTUnwrap(GenUIRenderDocument.parse(Data(json.utf8))), traits: GenUITraits(text: nil, displayScale: 3))
        block.frame = CGRect(x: 20, y: 120, width: 300, height: planner.height(width: 300))
        block.show(planner, width: 300, identity: UUID().uuidString, files: nil, runs: runs)
        try await settle()
    }

    private func settle() async throws {
        for _ in 0..<100 where !block.showsWhole { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(300))
    }

    /// The button's fill (its commonest colour) and its label's.
    private func look() throws -> (fill: RGBA, ink: RGBA) {
        let placed = try XCTUnwrap(block.built?.plan.root.flattened().first { $0.placed.key == "b" })
        let area = placed.frame.insetBy(dx: 12, dy: 6), size = CGSize(width: area.width.rounded(), height: area.height.rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            block.drawHierarchy(in: CGRect(x: -area.minX, y: -area.minY, width: block.bounds.width, height: block.bounds.height), afterScreenUpdates: true)
        }
        let source = try XCTUnwrap(image.cgImage), width = source.width, height = source.height
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
        var counts: [UInt32: Int] = [:]
        for i in stride(from: 0, to: bytes.count, by: 4) { counts[UInt32(bytes[i]) << 16 | UInt32(bytes[i + 1]) << 8 | UInt32(bytes[i + 2]), default: 0] += 1 }
        func color(_ key: UInt32) -> RGBA { RGBA(red: Double(key >> 16) / 255, green: Double(key >> 8 & 255) / 255, blue: Double(key & 255) / 255) }
        let fill = color(counts.max { $0.value < $1.value }!.key)
        // The commonest colour of the strokes: their edges blend with the fill, and resampling overshoots a little past the ink.
        let furthest = counts.filter { $0.value > 3 }.keys.map { color($0).contrast(with: fill) }.max()!
        let ink = color(counts.filter { color($0.key).contrast(with: fill) > 1 + (furthest - 1) * 0.7 }.max { $0.value < $1.value }!.key)
        return (fill, ink)
    }

    private func assertNear(_ color: RGBA, _ hex: String, _ what: String, line: UInt = #line) {
        let want = RGBA(hex: hex)!
        XCTAssertTrue(abs(color.red - want.red) < 0.02 && abs(color.green - want.green) < 0.02 && abs(color.blue - want.blue) < 0.02, "\(what): \(color.hexString), not \(hex)", line: line)
    }

    func testItIsBlackInLightAndLightInDark() async throws {
        try await show(#","variant":"primary""#, dark: false)
        var (fill, ink) = try look()
        assertNear(fill, "#000000", "light fill")
        assertNear(ink, "#ffffff", "light label")
        try await show(#","variant":"primary""#, dark: true)
        (fill, ink) = try look()
        assertNear(fill, "#f5f5f5", "dark fill")
        assertNear(ink, "#111111", "dark label")

        // The appearance changes under it.
        window.overrideUserInterfaceStyle = .light
        try await settle()
        (fill, ink) = try look()
        assertNear(fill, "#000000", "light again")
        assertNear(ink, "#ffffff", "light again")
    }

    func testTheOthersAreAsTheyWere() async throws {
        for (dark, secondary, text) in [(false, "#f8f8f8", "#000000"), (true, "#171717", "#ffffff")] {
            try await show(#","variant":"secondary""#, dark: dark)
            var (fill, ink) = try look()
            assertNear(fill, secondary, "secondary")
            assertNear(ink, text, "secondary")
            try await show(#","variant":"plain""#, dark: dark)
            assertNear(try look().fill, dark ? "#212121" : "#ffffff", "plain has none")
            // One that deletes is never the filled one; any other tone leaves it as it is.
            try await show(#","variant":"primary","tone":"danger""#, dark: dark)
            assertNear(try look().fill, dark ? "#212121" : "#ffffff", "danger is outlined")
            try await show(#","variant":"primary","tone":"success""#, dark: dark)
            (fill, ink) = try look()
            assertNear(fill, dark ? "#f5f5f5" : "#000000", "a tone")
            assertNear(ink, dark ? "#111111" : "#ffffff", "a tone")
        }
    }

    func testItReadsWhileItCantRunAndOnceChosen() async throws {
        try await show(#","variant":"primary""#, dark: true, runs: GenUIRuns(host: GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: false), sends: false, forms: false))
        var (fill, ink) = try look()
        print("BUTTON disabled dark \(fill.hexString) \(ink.hexString) \(fill.contrast(with: ink))")
        XCTAssertGreaterThan(fill.contrast(with: ink), 3)
        XCTAssertLessThan(fill.luminance, 0.4, "quieter than one that runs")

        for dark in [true, false] {
            try await show(#","variant":"primary","group":"g""#, dark: dark)
            let node = try XCTUnwrap(block.built?.choices["b"]?.node)
            XCTAssertEqual(node.pressedOpacity, 0.6)
            node.onPress?()
            try await settle()
            (fill, ink) = try look()
            print("BUTTON chosen \(dark ? "dark" : "light") \(fill.hexString) \(ink.hexString) \(fill.contrast(with: ink))")
            if dark { XCTAssertGreaterThan(fill.contrast(with: ink), 4.5) }
        }
    }

    func testAThemesOwnButtonIsFilledAsItsLabelIsDrawn() async throws {
        func theme(_ base: ThemeBase, _ colors: [ThemeRole: String]) -> CustomTheme {
            CustomTheme(id: "t", name: "T", base: base, colors: colors.mapValues { RGBA(hex: $0)! })
        }
        for base in [ThemeBase.dark, .light] {
            let dark = base == .dark
            try await show(#","variant":"primary""#, dark: dark, theme: theme(base, [.buttonPrimaryBackground: "#fabd2f", .buttonPrimaryTint: "#1d2021"]))
            var (fill, ink) = try look()
            assertNear(fill, "#fabd2f", "its fill")
            assertNear(ink, "#1d2021", "its label")
            for (role, color) in [(ThemeRole.buttonPrimaryBackground, "#4b2e83"), (.buttonPrimaryTint, "#ffffff"), (.buttonPrimaryTint, "#000000")] {
                try await show(#","variant":"primary""#, dark: dark, theme: theme(base, [role: color]))
                (fill, ink) = try look()
                XCTAssertGreaterThan(fill.contrast(with: ink), 4.5, "\(base) \(role) \(color): \(fill.hexString) \(ink.hexString)")
            }
        }
        // Another theme while it is on screen.
        let other = theme(.dark, [.buttonPrimaryBackground: "#7a0040", .buttonPrimaryTint: "#ffeeff"])
        try await show(#","variant":"primary""#, dark: true)
        ActiveTheme.current = other
        window.traitOverrides[ThemeTrait.self] = other
        try await settle()
        assertNear(try look().fill, "#7a0040", "the new theme's")
    }
}
#endif
