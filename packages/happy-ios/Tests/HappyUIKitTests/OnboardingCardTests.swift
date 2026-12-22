#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import XCTest

/// Add a card's words: the `card-bonus` promotion's reward, said from what
/// the server sends, never a fixed amount.
final class OnboardingCardTests: XCTestCase {
    private let us = Locale(identifier: "en_US")

    func testTheOfferIsSaidFromTheReward() {
        typealias Text = Strings.CloudOnboarding
        let reward = Promotion.Reward(credit: Money(minor: 1000, currency: "usd"), expiresInDays: 30)
        let offer = Text.cardBonus(reward, locale: us)
        XCTAssertEqual(offer.title, "Get $10 in free credit")
        XCTAssertEqual(offer.body, "Add a card to claim your credit, valid for 30 days. You won’t be charged now.")
        let oneDay = Text.cardBonus(.init(credit: Money(minor: 2550, currency: "usd"), expiresInDays: 1), locale: us)
        XCTAssertEqual(oneDay.title, "Get $25.50 in free credit")
        XCTAssertEqual(oneDay.body, "Add a card to claim your credit, valid for 1 day. You won’t be charged now.")
        let noExpiry = Text.cardBonus(.init(credit: Money(minor: 500, currency: "eur"), expiresInDays: nil), locale: us)
        XCTAssertEqual(noExpiry.title, "Get €5 in free credit")
        XCTAssertEqual(noExpiry.body, "Add a card to claim your credit. You won’t be charged now.")
        XCTAssertEqual(Text.cardBonus(.init(credit: Money(minor: 1000, currency: "jpy"), expiresInDays: 7), locale: us).title,
                       "Get ¥1,000 in free credit")
    }

    func testOnlyAnAvailablePromotionIsOffered() {
        let reward = Promotion.Reward(credit: Money(minor: 1000, currency: "usd"), expiresInDays: 30)
        XCTAssertEqual(Promotion(id: Promotion.cardBonus, reward: reward, status: .available).offer, reward)
        for status in [Promotion.Status.claimed, .notEligible, .unknown] {
            XCTAssertNil(Promotion(id: Promotion.cardBonus, reward: reward, status: status).offer)
        }
    }

    /// What credit buys shows whenever the promotion answers, offered or
    /// not (Steve, 2026-12-16); only a status this app can't read hides it.
    func testThePerksShowWheneverThePromotionAnswers() {
        let perks = [Promotion.Perk(emoji: "🤖", title: "AI for your agents", detail: "Happy Inference: GPT, Gemini, Grok, DeepSeek and Kimi, no API key needed")]
        for status in [Promotion.Status.available, .claimed, .notEligible] {
            XCTAssertEqual(Promotion(id: Promotion.cardBonus, perks: perks, reward: nil, status: status).shownPerks, perks, "\(status)")
        }
        XCTAssertEqual(Promotion(id: Promotion.cardBonus, perks: perks, reward: nil, status: .unknown).shownPerks, [])
    }

    /// Add credit's words: what the credit pays for, and Add saying the
    /// amount chosen, whole where it is.
    func testAddCreditSaysTheAmountChosen() {
        typealias Text = Strings.CloudOnboarding
        XCTAssertEqual(Text.addCredit(Money(minor: 1000, currency: "usd"), locale: us), "Add $10")
        XCTAssertEqual(Text.addCredit(Money(minor: 1250, currency: "usd"), locale: us), "Add $12.50")
        XCTAssertEqual(Text.amountText(Money(minor: 2000, currency: "eur"), locale: us), "€20")
        XCTAssertTrue(Text.creditBody(required: false).contains("Happy Inference"))
        XCTAssertTrue(Text.creditBody(required: true).contains("Happy Inference"))
        XCTAssertNotEqual(Text.creditBody(required: true), Text.creditBody(required: false))
        XCTAssertEqual(Text.creditUnavailable(skippable: true), "This server can’t take payments right now. Skip for now and add credit later.")
        XCTAssertEqual(Text.creditUnavailable(skippable: false), "This server can’t take payments right now. Try again later.")
    }
}
#endif
