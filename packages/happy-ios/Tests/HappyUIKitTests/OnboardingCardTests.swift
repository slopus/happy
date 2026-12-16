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
        XCTAssertEqual(offer.title, "Get $10 free credit")
        XCTAssertEqual(offer.body, "Add a card to claim, valid for 30 days. You won’t be charged now.")
        let oneDay = Text.cardBonus(.init(credit: Money(minor: 2550, currency: "usd"), expiresInDays: 1), locale: us)
        XCTAssertEqual(oneDay.title, "Get $25.50 free credit")
        XCTAssertEqual(oneDay.body, "Add a card to claim, valid for 1 day. You won’t be charged now.")
        let noExpiry = Text.cardBonus(.init(credit: Money(minor: 500, currency: "eur"), expiresInDays: nil), locale: us)
        XCTAssertEqual(noExpiry.title, "Get €5 free credit")
        XCTAssertEqual(noExpiry.body, "Add a card to claim. You won’t be charged now.")
        XCTAssertEqual(Text.cardBonus(.init(credit: Money(minor: 1000, currency: "jpy"), expiresInDays: 7), locale: us).title,
                       "Get ¥1,000 free credit")
    }

    func testOnlyAnAvailablePromotionIsOffered() {
        let reward = Promotion.Reward(credit: Money(minor: 1000, currency: "usd"), expiresInDays: 30)
        XCTAssertEqual(Promotion(id: Promotion.cardBonus, reward: reward, status: .available).offer, reward)
        for status in [Promotion.Status.claimed, .notEligible, .unknown] {
            XCTAssertNil(Promotion(id: Promotion.cardBonus, reward: reward, status: status).offer)
        }
    }
}
#endif
