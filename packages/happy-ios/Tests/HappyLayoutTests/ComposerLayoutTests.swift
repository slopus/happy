import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// agentInputLayout.test.ts.
final class MobileComposerGeometryTests: XCTestCase {
    private let metrics = MobileComposerMetrics.mobile

    func testTextStartsAtTheAddGlyphsLeftEdge() {
        let insets = AgentInputInsets(shellInset: 10, actionSize: 42, addIconSize: 26)
        XCTAssertEqual(insets.textInset, 18)
        XCTAssertEqual(insets.inputContainerPaddingLeft, 8)
        XCTAssertEqual(insets.inputContainerPaddingRight, 8)
        XCTAssertEqual(insets.textInset, insets.shellInset + (42 - 26) / 2)
        XCTAssertEqual(AgentInputInsets.mobile, insets)
    }

    func testOneMetricContractForHomeAndChat() {
        XCTAssertEqual(metrics, MobileComposerMetrics(
            shellRadius: 30,
            shellInset: 10,
            shellPaddingTop: 8,
            shellPaddingBottom: 8,
            inputMinHeight: 44,
            inputMaxHeight: 120,
            inputFontSize: 16,
            inputLineHeight: 22,
            inputPaddingTop: 4,
            inputPaddingBottom: 4,
            actionRowHeight: 42,
            actionSize: 42,
            addIconSize: 26,
            secondaryActionHeight: 40,
            primaryActionSize: 42,
            primaryActionMarginLeft: 8,
            attachmentExtraHeight: 82
        ))
        XCTAssertEqual(metrics.baseHeight, 102)
        XCTAssertEqual(metrics.chromeHeight, 58)
    }

    func testCollapsedTextStartsWhereTheCapsuleTurnsStraight() {
        let geometry = MobileCollapsedComposerGeometry()
        XCTAssertEqual(geometry.shellHeight, 56)
        XCTAssertEqual(geometry.shellRadius, 28)
        XCTAssertEqual(geometry.contentPaddingLeft, 7)
        XCTAssertEqual(geometry.contentPaddingRight, 7)
        XCTAssertEqual(geometry.inputPaddingLeft, 21)
        XCTAssertEqual(geometry.inputPaddingRight, 4)
        XCTAssertEqual(geometry.textInset, 28)
        XCTAssertEqual(geometry.textInset, geometry.shellRadius)
    }

    func testShellHeightGrowsWithTheInputAndAttachments() {
        XCTAssertEqual(metrics.composerHeight(inputHeight: 30), 102)
        XCTAssertEqual(metrics.composerHeight(inputHeight: 52), 118)
        XCTAssertEqual(metrics.composerHeight(inputHeight: 120), 186)
        XCTAssertEqual(metrics.composerHeight(inputHeight: 30, hasAttachments: true), 184)
    }

    func testIconMenuGeometry() {
        let geometry = metrics.menuGeometry(.icon)
        XCTAssertEqual(geometry.frame, ComposerGeometryStyle(width: .points(42), height: .points(42), flexShrink: 0))
        XCTAssertEqual(geometry.content, ComposerGeometryStyle(
            width: .fill, height: .fill, alignItems: .center, justifyContent: .center
        ))
    }

    /// The pair is right-aligned, so each chip keeps its slack outside the
    /// separator. Only the model shrinks; the effort is as wide as its label.
    func testModelMenuGeometry() {
        let geometry = metrics.menuGeometry(.model)
        XCTAssertEqual(geometry.frame, ComposerGeometryStyle(height: .points(40), minWidth: 0, flexShrink: 1))
        XCTAssertEqual(geometry.content, ComposerGeometryStyle(
            height: .points(40), minWidth: 0, flexDirectionRow: true, alignItems: .center,
            justifyContent: .flexEnd, borderRadius: 20, paddingLeft: 12, paddingRight: 4, gap: 7
        ))
    }

    func testEffortMenuGeometry() {
        let geometry = metrics.menuGeometry(.effort)
        XCTAssertEqual(geometry.frame, ComposerGeometryStyle(height: .points(40), flexShrink: 0))
        XCTAssertEqual(geometry.content, ComposerGeometryStyle(
            height: .points(40), minWidth: 0, flexDirectionRow: true, alignItems: .center,
            justifyContent: .flexStart, borderRadius: 20, paddingLeft: 0, paddingRight: 0, gap: 4
        ))
    }

    func testPermissionMenuGeometry() {
        let geometry = metrics.menuGeometry(.permission)
        XCTAssertEqual(geometry.frame, ComposerGeometryStyle(height: .points(40), flexShrink: 0))
        XCTAssertEqual(geometry.content, ComposerGeometryStyle(
            height: .points(40), flexDirectionRow: true, alignItems: .center,
            justifyContent: .center, borderRadius: 20, paddingLeft: 4, paddingRight: 8
        ))
    }

    /// The frame never carries the label's padding or gap.
    func testMenuFramesCarryNoPadding() {
        for variant in [ComposerControl.icon, .model, .effort, .permission] {
            let frame = metrics.menuGeometry(variant).frame
            XCTAssertNil(frame.paddingLeft)
            XCTAssertNil(frame.paddingRight)
            XCTAssertNil(frame.gap)
        }
    }

    func testRowAndCircularButtonsMatchInBothComposers() {
        XCTAssertEqual(metrics.actionRowGeometry, ComposerGeometryStyle(
            height: .points(42), flexDirectionRow: true, alignItems: .center,
            justifyContent: .flexStart, paddingHorizontal: 0, gap: 2
        ))
        XCTAssertEqual(metrics.actionGeometry(primary: false), ComposerGeometryStyle(
            width: .points(42), height: .points(42), flexShrink: 0, alignItems: .center,
            justifyContent: .center, borderRadius: 21
        ))
        XCTAssertEqual(metrics.actionGeometry(primary: true), ComposerGeometryStyle(
            width: .points(42), height: .points(42), flexShrink: 0, alignItems: .center,
            justifyContent: .center, borderRadius: 21, marginLeft: 8
        ))
    }

    /// [+] [ permission … model · effort ] [send]: the middle box is the
    /// row's only flexible child, and inside it only the model gives way.
    func testEveryChipSitsInOneMiddleBox() {
        XCTAssertEqual(metrics.middleGeometry, ComposerGeometryStyle(
            height: .points(42), minWidth: 0, flex: 1, flexDirectionRow: true, alignItems: .center,
            justifyContent: .flexStart, overflowHidden: true, gap: 2
        ))
        XCTAssertEqual(metrics.actionGeometry(primary: false).flexShrink, 0)
        XCTAssertEqual(metrics.actionGeometry(primary: true).flexShrink, 0)
        XCTAssertEqual(metrics.menuGeometry(.permission).frame.flexShrink, 0)
        XCTAssertEqual(metrics.menuGeometry(.effort).frame.flexShrink, 0)
        XCTAssertEqual(metrics.menuGeometry(.model).frame.flexShrink, 1)
        XCTAssertEqual(metrics.menuGeometry(.model).frame.minWidth, 0)
    }

    func testPaddingResolvesLikeYoga() {
        XCTAssertEqual(ComposerGeometryStyle(paddingLeft: 3, paddingHorizontal: 8).resolvedPaddingLeft, 3)
        XCTAssertEqual(ComposerGeometryStyle(paddingLeft: 3, paddingHorizontal: 8).resolvedPaddingRight, 8)
        XCTAssertEqual(ComposerGeometryStyle().resolvedPaddingLeft, 0)
    }
}

/// multiTextInputLayout.test.ts.
final class MultiTextInputLayoutTests: XCTestCase {
    private func resolve(
        _ contentHeight: CGFloat, _ maxHeight: CGFloat, _ lineHeight: CGFloat,
        _ paddingTop: CGFloat, _ paddingBottom: CGFloat, _ minimumHeight: CGFloat?, _ chrome: CGFloat
    ) -> MultiTextInputLayout {
        MultiTextInputLayout(
            contentHeight: contentHeight,
            maxHeight: maxHeight,
            lineHeight: lineHeight,
            paddingTop: paddingTop,
            paddingBottom: paddingBottom,
            minimumHeight: minimumHeight,
            containerChromeHeight: chrome
        )
    }

    func testOneLine() {
        XCTAssertEqual(resolve(22, 120, 22, 0, 0, nil, 0), .init(height: 22, containerHeight: 22, scrollEnabled: false))
    }

    func testMultilineGrowth() {
        XCTAssertEqual(resolve(66, 120, 22, 0, 0, nil, 0), .init(height: 66, containerHeight: 66, scrollEnabled: false))
    }

    func testCapEnablesScrolling() {
        XCTAssertEqual(resolve(180, 120, 22, 0, 0, nil, 0), .init(height: 120, containerHeight: 120, scrollEnabled: true))
    }

    func testShrinkingBelowCap() {
        XCTAssertEqual(resolve(44, 120, 22, 0, 0, nil, 0), .init(height: 44, containerHeight: 44, scrollEnabled: false))
    }

    func testVerticalPaddingContributesMinimum() {
        XCTAssertEqual(resolve(10, 120, 22, 4, 6, nil, 0), .init(height: 32, containerHeight: 32, scrollEnabled: false))
    }

    func testExplicitMinimumKeepsACompactInputTallEnough() {
        XCTAssertEqual(resolve(10, 120, 22, 4, 6, 44, 0), .init(height: 44, containerHeight: 44, scrollEnabled: false))
    }

    func testComposerChromeGrowsWithMultilineInput() {
        XCTAssertEqual(resolve(66, 120, 22, 0, 0, 44, 66), .init(height: 66, containerHeight: 132, scrollEnabled: false))
    }

    func testClearedTextWithAStaleMeasurementReturnsToTheMinimum() {
        let layout = MultiTextInputLayout(
            contentHeight: 120,
            hasText: false,
            maxHeight: 120,
            lineHeight: 24,
            paddingTop: 8,
            paddingBottom: 4,
            minimumHeight: 44,
            containerChromeHeight: 66
        )
        XCTAssertEqual(layout, .init(height: 44, containerHeight: 110, scrollEnabled: false))
    }
}

final class AgentInputCardLayoutTests: XCTestCase {
    /// An iPhone 15's card: 393 less the composer's 8 + 8.
    private func card(
        text: CGFloat = 30,
        hasText: Bool = true,
        attachments: Int = 0,
        border: CGFloat = 0,
        showsAdd: Bool = false,
        permission: CGSize? = nil,
        model: CGSize? = nil,
        modelIsMenu: Bool = true,
        effort: CGSize? = nil,
        ruflo: CGSize? = nil,
        minHeight: CGFloat? = nil,
        zenMode: Bool = false,
        offersExpand: Bool = false,
        recording: Bool = false
    ) -> AgentInputCardLayout {
        AgentInputCardLayout(.init(
            width: 377,
            borderWidth: border,
            attachmentCount: attachments,
            textContentHeight: text,
            hasText: hasText,
            inputMinHeight: minHeight,
            showsAdd: showsAdd,
            permission: permission.map(AgentInputCardLayout.Chip.init),
            model: model.map(AgentInputCardLayout.Chip.init),
            modelIsMenu: modelIsMenu,
            effort: effort.map(AgentInputCardLayout.Chip.init),
            separator: effort == nil ? .zero : CGSize(width: 5, height: 17),
            ruflo: ruflo.map(AgentInputCardLayout.Chip.init),
            zenMode: zenMode,
            offersExpand: offersExpand,
            recording: recording
        ))
    }

    func testOneLineCard() {
        let layout = card()
        assertSize(layout.size, CGSize(width: 377, height: 102))
        XCTAssertNil(layout.attachments)
        assertFrame(layout.inputContainer, rect(10, 8, 357, 44))
        assertFrame(layout.text, rect(18, 15, 341, 30))
        XCTAssertFalse(layout.textScrolls)
        assertFrame(layout.actionRow, rect(10, 52, 357, 42))
        XCTAssertNil(layout.add)
        assertFrame(layout.primary, rect(325, 52, 42, 42))
        assertFrame(layout.middle, rect(10, 52, 305, 42))
    }

    /// Dictating, the words wrap 8 short of the 110 recording circle
    /// centred on send (346): at 291 - 8, and are measured at that width.
    func testDictatedTextWrapsClearOfTheRecordingCircle() {
        let layout = card(recording: true)
        assertFrame(layout.text, rect(18, 15, 265, 30))
        assertFrame(layout.primary, rect(325, 52, 42, 42))
        assertFrame(layout.actionRow, rect(10, 52, 357, 42))
        let input = AgentInputCardLayout.Input(width: 377, textContentHeight: 0, hasText: false, recording: true)
        XCTAssertEqual(AgentInputCardLayout.textWidth(input), 265)
        assertFrame(card(recording: false).text, rect(18, 15, 341, 30))
    }

    /// The card is the height agentInputLayout.ts promises for each input.
    func testHeightMatchesTheMetricContract() {
        let metrics = MobileComposerMetrics.mobile
        XCTAssertEqual(card(text: 30).size.height, metrics.composerHeight(inputHeight: 30))
        XCTAssertEqual(card(text: 52).size.height, metrics.composerHeight(inputHeight: 52))
        XCTAssertEqual(card(text: 120).size.height, metrics.composerHeight(inputHeight: 120))
        XCTAssertEqual(card(attachments: 2).size.height, metrics.composerHeight(inputHeight: 30, hasAttachments: true))
    }

    func testTextGrowsThenScrollsAtTheCap() {
        let grown = card(text: 74)
        assertFrame(grown.inputContainer, rect(10, 8, 357, 82))
        assertFrame(grown.text, rect(18, 12, 341, 74))
        XCTAssertFalse(grown.textScrolls)

        let capped = card(text: 300)
        assertFrame(capped.inputContainer, rect(10, 8, 357, 128))
        assertFrame(capped.text, rect(18, 12, 341, 120))
        XCTAssertTrue(capped.textScrolls)
        XCTAssertEqual(capped.size.height, 186)
    }

    /// Five lines fit; from the sixth the text scrolls and the full-screen
    /// editor's button shows over send, in its column: send's size and
    /// centre, 8 in from the card's top as send is 8 in from its foot, the
    /// lines wrapping clear of it.
    func testExpandShowsOnceTheTextScrolls() throws {
        let five = card(text: 118, offersExpand: true)
        XCTAssertFalse(five.textScrolls)
        XCTAssertNil(five.expand)
        XCTAssertEqual(five.textTrailingInset, 0)

        let six = card(text: 140, offersExpand: true)
        XCTAssertTrue(six.textScrolls)
        assertFrame(six.text, rect(18, 12, 341, 120))
        assertFrame(six.expand, rect(325, 8, 42, 42))
        assertFrame(six.primary, rect(325, 136, 42, 42))
        let expand = try XCTUnwrap(six.expand)
        XCTAssertEqual(expand.size, six.primary.size)
        XCTAssertEqual(expand.midX, six.primary.midX)
        XCTAssertEqual(expand.minY, six.size.height - six.primary.maxY)
        XCTAssertEqual(six.textTrailingInset, 34)
        XCTAssertEqual(six.size, card(text: 140).size)

        let unoffered = card(text: 140)
        XCTAssertNil(unoffered.expand)
        XCTAssertEqual(unoffered.textTrailingInset, 0)
    }

    /// A cleared input drops to one line whatever was last measured.
    func testEmptyInputIgnoresAStaleMeasurement() {
        let layout = card(text: 120, hasText: false)
        assertFrame(layout.text, rect(18, 15, 341, 30))
        XCTAssertEqual(layout.size.height, 102)
    }

    func testMinimumHeightOverride() {
        let layout = card(minHeight: 60)
        assertFrame(layout.inputContainer, rect(10, 8, 357, 60))
        assertFrame(layout.text, rect(18, 23, 341, 30))
        XCTAssertEqual(layout.size.height, 118)
    }

    func testAttachmentStripAboveTheInput() {
        let layout = card(attachments: 3)
        assertFrame(layout.attachments, rect(0, 12, 377, 70))
        XCTAssertEqual(layout.attachmentInsets, .init(leading: 18, top: 6, trailing: 18))
        assertFrame(layout.inputContainer, rect(10, 90, 357, 44))
        assertFrame(layout.actionRow, rect(10, 134, 357, 42))
        XCTAssertEqual(layout.size.height, 184)
        XCTAssertEqual(layout.size.height, MobileComposerMetrics.mobile.composerHeight(inputHeight: 30, hasAttachments: true))
    }

    /// The photos start at the text's left edge, as far down from the
    /// card's top as that edge is in from its side, and every remove
    /// button is inside the strip and the card: nothing is cut.
    func testPhotosLineUpWithTheTextAndNothingIsCut() throws {
        for border in [CGFloat(0), 0.5] {
            let layout = card(text: 52, attachments: 3, border: border)
            let strip = try XCTUnwrap(layout.attachments)
            let placed = AgentInputCardLayout.attachmentThumbnails(count: 3, insets: layout.attachmentInsets)
            let photos = placed.frames.map { $0.offsetBy(dx: strip.minX, dy: strip.minY) }
            XCTAssertEqual(photos[0].minX, layout.text.minX, accuracy: 1e-9)
            XCTAssertEqual(photos[0].minY, layout.text.minX, accuracy: 1e-9)
            for photo in placed.frames {
                let remove = AgentInputCardLayout.attachmentRemoveButton.offsetBy(dx: photo.minX, dy: photo.minY)
                XCTAssertGreaterThanOrEqual(remove.minY, 0)
                XCTAssertLessThanOrEqual(remove.maxY, strip.height)
                XCTAssertLessThanOrEqual(remove.maxX, placed.contentWidth)
                let inCard = remove.offsetBy(dx: strip.minX, dy: strip.minY)
                XCTAssertGreaterThanOrEqual(inCard.minY, border)
                XCTAssertLessThanOrEqual(inCard.maxY, layout.inputContainer.minY)
            }
            XCTAssertGreaterThanOrEqual(strip.minX, border)
            XCTAssertLessThanOrEqual(strip.maxX, layout.size.width - border)
        }
        let layout = card(attachments: 3)
        let placed = AgentInputCardLayout.attachmentThumbnails(count: 3, insets: layout.attachmentInsets)
        assertFrame(placed.frames[0], rect(18, 6, 64, 64))
        assertFrame(placed.frames[1], rect(90, 6, 64, 64))
        assertFrame(placed.frames[2], rect(162, 6, 64, 64))
        // The last button ends 12 before the content does.
        XCTAssertEqual(placed.contentWidth, 244)
        assertFrame(AgentInputCardLayout.attachmentRemoveButton.offsetBy(dx: placed.frames[2].minX, dy: placed.frames[2].minY), rect(214, 0, 18, 18))
    }

    /// A thumbnail still being read: Telegram's 32pt disc in its middle,
    /// clear of the remove button.
    func testAThumbnailBeingReadHasItsRingInTheMiddle() {
        assertFrame(AgentInputCardLayout.attachmentProgress, rect(16, 16, 32, 32))
        XCTAssertFalse(AgentInputCardLayout.attachmentProgress.intersects(AgentInputCardLayout.attachmentRemoveButton))
    }

    func testBorderInsetsEverything() {
        let layout = card(border: 0.5)
        assertFrame(layout.inputContainer, rect(10.5, 8.5, 356, 44))
        assertFrame(layout.primary, rect(324.5, 52.5, 42, 42))
        XCTAssertEqual(layout.size.height, 103)
    }

    /// [+] 2 [ permission ·spacer· model · effort ] 2 8 [send]
    func testChipsInTheMiddleBox() {
        let layout = card(
            showsAdd: true,
            permission: CGSize(width: 30, height: 17),
            model: CGSize(width: 80, height: 17),
            effort: CGSize(width: 40, height: 17)
        )
        assertFrame(layout.add, rect(10, 52, 42, 42))
        assertFrame(layout.middle, rect(54, 52, 261, 42))
        assertFrame(layout.primary, rect(325, 52, 42, 42))

        let content = layout.middleContent
        // 4 + 30 + 8, label centred.
        assertFrame(content.permission?.frame, rect(0, 1, 42, 40))
        assertFrame(content.permission?.label, rect(6, 11.5, 30, 17))
        // The spacer takes the 70 left over; 12 + 80 + 4, label flush right.
        assertFrame(content.model?.frame, rect(116, 1, 96, 40))
        assertFrame(content.model?.label, rect(16, 11.5, 80, 17))
        assertFrame(content.separator, rect(214, 12.5, 5, 17))
        // As wide as its label.
        assertFrame(content.effort?.frame, rect(221, 1, 40, 40))
        assertFrame(content.effort?.label, rect(0, 11.5, 40, 17))
        XCTAssertEqual(content.effort?.frame.maxX, layout.middle.width)
        // Its last word is 10 from send, as the model's is from it across
        // the separator less the dot's own 5 (2 + 2), and as a lone model is.
        XCTAssertEqual(layout.primary.minX - (layout.middle.minX + 221 + 40), 10)
        XCTAssertEqual(221 - (116 + 96) - 5, 4)
        let alone = card(model: CGSize(width: 80, height: 17))
        XCTAssertEqual(alone.primary.minX - (alone.middle.minX + (alone.middleContent.model?.frame.maxX ?? 0)), 10)
    }

    /// [+] 2 [ ·spacer· ruflo model · effort ] 2 8 [send]: Ruflo's capsule
    /// stands just before the model, which keeps its place and is still
    /// the only thing that gives way.
    func testRufloStandsBeforeTheModel() {
        let layout = card(
            showsAdd: true,
            model: CGSize(width: 80, height: 17),
            effort: CGSize(width: 40, height: 17),
            ruflo: CGSize(width: 70, height: 17)
        )
        let content = layout.middleContent
        // 261 less 4 gaps, the 5 dot, effort's 40, Ruflo's 8 + 70 + 8 and
        // the model's 96 leaves the spacer 26.
        assertFrame(content.ruflo?.frame, rect(28, 1, 86, 40))
        assertFrame(content.ruflo?.label, rect(8, 11.5, 70, 17))
        // The capsule: 24 tall, centred in the chip's 40.
        assertFrame(content.rufloCapsule, rect(0, 8, 86, 24))
        // Model, dot and effort where they stand without it.
        let without = card(showsAdd: true, model: CGSize(width: 80, height: 17), effort: CGSize(width: 40, height: 17)).middleContent
        XCTAssertEqual(content.model, without.model)
        XCTAssertEqual(content.separator, without.separator)
        XCTAssertEqual(content.effort, without.effort)
        XCTAssertEqual(content.model?.frame.minX, 116)
        XCTAssertNil(without.ruflo)
        XCTAssertNil(without.rufloCapsule)

        // A long model name gives way; Ruflo and effort keep their widths.
        let long = card(
            showsAdd: true,
            model: CGSize(width: 300, height: 17),
            effort: CGSize(width: 40, height: 17),
            ruflo: CGSize(width: 70, height: 17)
        ).middleContent
        assertFrame(long.ruflo?.frame, rect(2, 1, 86, 40))
        assertFrame(long.model?.frame, rect(90, 1, 122, 40))
        assertFrame(long.effort?.frame, rect(221, 1, 40, 40))
        // Zen mode drops it with the rest.
        XCTAssertEqual(card(model: CGSize(width: 80, height: 17), ruflo: CGSize(width: 70, height: 17), zenMode: true).middleContent, .init())
    }

    /// AgentInput.tsx in zen mode: `!zenMode &&` drops add, permission,
    /// model and effort; the middle box keeps only its spacer.
    func testZenModeLeavesTheTextAndSend() {
        let layout = card(
            attachments: 1,
            showsAdd: true,
            permission: CGSize(width: 30, height: 17),
            model: CGSize(width: 80, height: 17),
            effort: CGSize(width: 40, height: 17),
            zenMode: true
        )
        XCTAssertNil(layout.add)
        assertFrame(layout.middle, rect(10, 134, 305, 42))
        assertFrame(layout.primary, rect(325, 134, 42, 42))
        XCTAssertEqual(layout.middleContent, AgentInputCardLayout.MiddleContent())
        // Pictures already picked stay, and the height doesn't move.
        assertFrame(layout.attachments, rect(0, 12, 377, 70))
        XCTAssertEqual(layout.size.height, card(attachments: 1, showsAdd: true).size.height)
        XCTAssertEqual(card(zenMode: true), card())
    }

    /// A long model name is the only thing cut; effort keeps its corner.
    func testOnlyTheModelShrinks() {
        let layout = card(
            showsAdd: true,
            permission: CGSize(width: 30, height: 17),
            model: CGSize(width: 300, height: 17),
            effort: CGSize(width: 40, height: 17)
        )
        let content = layout.middleContent
        assertFrame(content.permission?.frame, rect(0, 1, 42, 40))
        assertFrame(content.model?.frame, rect(46, 1, 166, 40))
        assertFrame(content.model?.label, rect(0, 11.5, 166, 17))
        assertFrame(content.effort?.frame, rect(221, 1, 40, 40))
    }

    func testModelWithoutAMenuUsesThePlainChipPadding() {
        let layout = card(model: CGSize(width: 80, height: 17), modelIsMenu: false)
        // 305 wide: [spacer] 2 [8 + 80].
        assertFrame(layout.middleContent.model?.frame, rect(217, 1, 88, 40))
        assertFrame(layout.middleContent.model?.label, rect(8, 11.5, 80, 17))
        XCTAssertNil(layout.middleContent.permission)
        XCTAssertNil(layout.middleContent.effort)
        XCTAssertNil(layout.middleContent.separator)
    }

    func testAttachmentThumbnails() {
        let placed = AgentInputCardLayout.attachmentThumbnails(count: 3)
        XCTAssertEqual(placed.frames.count, 3)
        assertFrame(placed.frames[0], rect(4, 0, 64, 64))
        assertFrame(placed.frames[1], rect(76, 0, 64, 64))
        assertFrame(placed.frames[2], rect(148, 0, 64, 64))
        XCTAssertEqual(placed.contentWidth, 216)
        XCTAssertEqual(AgentInputCardLayout.attachmentThumbnails(count: 0).contentWidth, 0)
        assertFrame(AgentInputCardLayout.attachmentRemoveButton, rect(52, -6, 18, 18))
    }
}

final class AgentInputLayoutTests: XCTestCase {
    private let oneLine = AgentInputCardLayout.Input(width: 0, textContentHeight: 30, hasText: true)

    func testCardAloneInTheContainerPadding() {
        let layout = AgentInputLayout(.init(width: 393, card: oneLine))
        XCTAssertNil(layout.status)
        XCTAssertNil(layout.usage)
        assertFrame(layout.card, rect(8, 8, 377, 102))
        XCTAssertEqual(layout.cardOffset, 8)
        XCTAssertEqual(layout.cardLayout?.size.width, 377)
        assertSize(layout.size, CGSize(width: 393, height: 118))
        assertFrame(layout.inner, rect(8, 8, 377, 102))
    }

    func testStatusAndUsageRowsAroundTheCard() {
        let layout = AgentInputLayout(.init(
            width: 393,
            statusText: CGSize(width: 100, height: 13),
            card: oneLine,
            usageWeek: CGSize(width: 60, height: 13),
            usageContext: CGSize(width: 70, height: 13)
        ))
        assertFrame(layout.status?.frame, rect(8, 8, 377, 20))
        assertFrame(layout.status?.dot, rect(24, 13.5, 6, 6))
        assertFrame(layout.status?.text, rect(34, 9.5, 100, 13))
        assertFrame(layout.card, rect(8, 28, 377, 102))
        XCTAssertEqual(layout.cardOffset, 28)

        assertFrame(layout.usage?.frame, rect(8, 130, 377, 20))
        assertFrame(layout.usage?.context, rect(278, 136, 89, 14))
        assertFrame(layout.usage?.contextText, rect(278, 136.5, 70, 13))
        assertFrame(layout.usage?.gauge, rect(353, 136, 14, 14))
        assertFrame(layout.usage?.week, rect(208, 136.5, 60, 13))
        assertSize(layout.size, CGSize(width: 393, height: 158))
        assertFrame(layout.inner, rect(8, 8, 377, 142))
    }

    func testWeekAloneSitsAtTheRightEdge() {
        let layout = AgentInputLayout(.init(width: 393, card: oneLine, usageWeek: CGSize(width: 60, height: 13)))
        assertFrame(layout.usage?.frame, rect(8, 110, 377, 19))
        assertFrame(layout.usage?.week, rect(307, 116, 60, 13))
        XCTAssertNil(layout.usage?.context)
        XCTAssertNil(layout.usage?.gauge)
    }

    func testStatusTextIsCutAtTheRowsPadding() {
        let layout = AgentInputLayout(.init(width: 393, statusText: CGSize(width: 500, height: 13), card: oneLine))
        // 8 + 377 - 16 - 34.
        assertFrame(layout.status?.text, rect(34, 9.5, 335, 13))
    }

    func testWideScreensCentreTheInnerContainer() {
        let layout = AgentInputLayout(.init(
            width: 900,
            paddingH: AgentInputLayout.Metrics.containerPaddingHWide,
            maxContentWidth: 800,
            card: oneLine
        ))
        assertFrame(layout.card, rect(50, 8, 800, 102))
    }

    func testAutocompleteFloatsAboveTheComposer() {
        let layout = AgentInputLayout(.init(width: 393, card: oneLine))
        assertFrame(layout.autocomplete(rows: 3, border: 0.5), rect(16, -145, 361, 145))
        assertFrame(layout.autocomplete(rows: 10, border: 0.5), rect(16, -320, 361, 320))
        assertFrame(layout.autocomplete(rows: 0, border: 0), rect(16, 0, 361, 0))
    }

    func testWideScreensRunTheListToTheInnerEdges() {
        let layout = AgentInputLayout(.init(
            width: 900,
            paddingH: AgentInputLayout.Metrics.containerPaddingHWide,
            maxContentWidth: 800,
            card: oneLine
        ))
        assertFrame(layout.autocomplete(rows: 2, border: 0.5), rect(50, -97, 800, 97))
    }
}

final class ComposerTokenTests: XCTestCase {
    func testEveryComposerTokenParsed() {
        let magenta = RGBA(red: 1, green: 0, blue: 1, alpha: 0.999)
        for token in Palette.composer {
            XCTAssertNotEqual(token.light, magenta)
            XCTAssertNotEqual(token.dark, magenta)
        }
    }

    func testThemeValuesFromHappyApp() {
        XCTAssertEqual(Palette.composerPrimaryInactive, ColorToken(light: RGBA(hex: "#D1D1D6")!, dark: RGBA(hex: "#3A3A3C")!))
        XCTAssertEqual(Palette.composerStopFill.dark, RGBA(hex: "#F5F5F5"))
        XCTAssertEqual(Palette.composerFrostedOverlay.light.alpha, 0.82)
        XCTAssertEqual(Palette.sessionStatusThinking.light, RGBA(hex: "#007AFF"))
        XCTAssertEqual(TextStyles.composerInput, TextStyle(.regular, size: 16, lineHeight: 22))
    }

    func testContextGaugeIntensity() {
        XCTAssertEqual(ContextGauge.intensity(percent: 0), 0.35, accuracy: 0.0001)
        XCTAssertEqual(ContextGauge.intensity(percent: 50), 0.675, accuracy: 0.0001)
        XCTAssertEqual(ContextGauge.intensity(percent: 140), 1, accuracy: 0.0001)
    }
}

final class ComposerEditorLayoutTests: XCTestCase {
    /// An iPhone 15 (393 × 852, 59 over and 34 under) with the keyboard up
    /// at 516: the text 16 in from both sides and 8 down, 8 above the
    /// keyboard; its first lines clear of the 44pt button 8 from the right.
    func testOverTheKeyboard() {
        let layout = ComposerEditorLayout(
            size: CGSize(width: 393, height: 852),
            safeArea: .init(top: 59, bottom: 34),
            keyboardTop: 516
        )
        assertFrame(layout.collapse, rect(341, 63, 44, 44))
        assertFrame(layout.text, rect(16, 67, 361, 441))
        assertFrame(layout.collapseClearance, rect(325, 0, 36, 40))
    }

    /// The keyboard down: the text runs to the safe area's bottom; side
    /// insets (landscape) push both in.
    func testKeyboardDownInLandscape() {
        let layout = ComposerEditorLayout(
            size: CGSize(width: 852, height: 393),
            safeArea: .init(top: 0, left: 59, bottom: 21, right: 59),
            keyboardTop: nil
        )
        assertFrame(layout.collapse, rect(741, 4, 44, 44))
        assertFrame(layout.text, rect(75, 8, 702, 356))
        assertFrame(layout.collapseClearance, rect(666, 0, 36, 40))
    }

    /// A keyboard below the safe area's bottom (a hardware keyboard's bar)
    /// leaves the text at the safe area.
    func testKeyboardBelowTheSafeArea() {
        let layout = ComposerEditorLayout(
            size: CGSize(width: 393, height: 852),
            safeArea: .init(top: 59, bottom: 34),
            keyboardTop: 830
        )
        XCTAssertEqual(layout.text.maxY, 852 - 34 - 8)
    }
}
