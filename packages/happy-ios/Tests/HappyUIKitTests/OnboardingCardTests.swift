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
        XCTAssertEqual(Text.cardBonus(reward, locale: us), "Get $10 of credit, valid for 30 days. You won’t be charged now.")
        XCTAssertEqual(Text.cardBonus(.init(credit: Money(minor: 2550, currency: "usd"), expiresInDays: 1), locale: us),
                       "Get $25.50 of credit, valid for 1 day. You won’t be charged now.")
        XCTAssertEqual(Text.cardBonus(.init(credit: Money(minor: 500, currency: "eur"), expiresInDays: nil), locale: us),
                       "Get €5 of credit. You won’t be charged now.")
        XCTAssertEqual(Text.cardBonus(.init(credit: Money(minor: 1000, currency: "jpy"), expiresInDays: 7), locale: us),
                       "Get ¥1,000 of credit, valid for 7 days. You won’t be charged now.")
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
