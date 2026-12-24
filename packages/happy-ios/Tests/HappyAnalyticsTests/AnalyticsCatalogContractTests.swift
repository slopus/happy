import Foundation
import XCTest
@testable import HappyAnalytics
@testable import HappyCore
import HappyWire

/// The shared catalog (`docs/analytics-catalog.json`, byte-identical in the
/// desktop and Android apps) against the Swift one: every event whose
/// clients include `ios`, its properties, each property's values, whether
/// it may be null or left out, and the common properties.
final class AnalyticsCatalogContractTests: XCTestCase {
    private struct UnknownType: Error, CustomStringConvertible {
        let spec: JSONValue
        var description: String { "unknown property type \(spec)" }
    }

    private func catalog() throws -> JSONValue {
        var root = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath()
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("docs/analytics-catalog.json"))
        return try JSONDecoder().decode(JSONValue.self, from: data)
    }

    /// A catalog property as the Swift schema would describe it.
    private func expected(_ spec: JSONValue, shared: [String: JSONValue]) throws -> AnalyticsSchema.Property {
        func words(_ value: JSONValue?) throws -> [String] {
            let list = value?.stringValue.flatMap { shared[$0] } ?? value
            return try XCTUnwrap(list?.arrayValue?.compactMap(\.stringValue), "\(spec)")
        }
        let kind: AnalyticsSchema.Property.Kind
        if let list = spec["enum"] {
            kind = .words(try words(list))
        } else {
            switch spec["type"]?.stringValue {
            case "count": kind = .count
            case "bool": kind = .bool
            case "version": kind = .version
            case "os_version": kind = .osVersion
            case "signal": kind = .signal
            case "class_name": kind = .className
            case "frame_list": kind = .frameList
            case "build_uuid": kind = .buildUUID
            case "hash": kind = .hash
            case "happy_identity": kind = .happyIdentity
            // A type the Swift schema can't say is a mismatch, never a skip.
            default: throw UnknownType(spec: spec)
            }
        }
        return AnalyticsSchema.Property(kind: kind, nullable: spec["nullable"] == .bool(true), optional: spec["optional"] == .bool(true))
    }

    /// Word lists compare as sets; their order means nothing.
    private func normalized(_ property: AnalyticsSchema.Property) -> AnalyticsSchema.Property {
        var property = property
        if case .words(let words) = property.kind { property.kind = .words(words.sorted()) }
        return property
    }

    private func forIOS(_ spec: JSONValue) -> Bool {
        guard let clients = spec["clients"]?.arrayValue else { return true }
        return clients.contains(.string("ios"))
    }

    func testEveryIOSEventAndPropertyMatchesTheSharedCatalog() throws {
        let catalog = try catalog()
        let shared = try XCTUnwrap(catalog["shared_enums"]?.objectValue)
        let events = try XCTUnwrap(catalog["events"]?.objectValue).filter { forIOS($0.value) }
        XCTAssertEqual(Set(AnalyticsSchema.events.keys), Set(events.keys), "the iOS events")
        for (name, spec) in events {
            // A property may be another client's alone (its own "clients"), as a common one may.
            let properties = try XCTUnwrap(spec["properties"]?.objectValue, name).filter { forIOS($0.value) }
            let swift = try XCTUnwrap(AnalyticsSchema.events[name], name)
            XCTAssertEqual(Set(swift.keys), Set(properties.keys), "\(name)'s properties")
            for (property, propertySpec) in properties {
                guard let ours = swift[property] else { continue }
                XCTAssertEqual(normalized(ours), normalized(try expected(propertySpec, shared: shared)), "\(name).\(property)")
            }
        }
    }

    func testCommonPropertiesMatchTheSharedCatalog() throws {
        let catalog = try catalog()
        let shared = try XCTUnwrap(catalog["shared_enums"]?.objectValue)
        let common = try XCTUnwrap(catalog["common"]?.objectValue).filter { forIOS($0.value) }
        XCTAssertEqual(Set(AnalyticsSchema.common.keys), Set(common.keys))
        for (name, spec) in common {
            guard let ours = AnalyticsSchema.common[name] else { continue }
            XCTAssertEqual(normalized(ours), normalized(try expected(spec, shared: shared)), name)
        }
    }

    /// The catalog's prefix table, row by row, is the Swift one.
    func testTheModelFamilyRuleMatchesTheSharedCatalog() throws {
        let rules = try XCTUnwrap(catalog()["model_family_rule"]?["rules"]?.arrayValue)
        let shared = rules.compactMap { rule -> [String]? in rule.arrayValue?.compactMap(\.stringValue) }
        XCTAssertEqual(shared, AnalyticsEvent.ModelFamily.rules.map { [$0.0, $0.1.rawValue] })
        XCTAssertEqual(AnalyticsEvent.ModelFamily(model: "claude_work:anthropic/claude-opus-4-5"), .claudeOpus)
        XCTAssertEqual(AnalyticsEvent.ModelFamily(model: "openai/gpt-5.1-codex"), .gpt)
        XCTAssertEqual(AnalyticsEvent.ModelFamily(model: "claude-opus-4-5"), .other)
        XCTAssertEqual(AnalyticsEvent.ModelFamily(model: "acme/secret-project-model"), .other)
        XCTAssertEqual(AnalyticsEvent.ModelFamily(model: "Anthropic/Opus"), .other)
    }

    /// The catalog's crash signature types, by their own words, are the
    /// Swift schema's checks.
    func testTheCrashSignatureTypesMatchTheSharedCatalog() throws {
        let types = try XCTUnwrap(catalog()["types"]?.objectValue)
        XCTAssertEqual(types["class_name"]?.stringValue?.contains("^[A-Za-z_$][A-Za-z0-9_$.]{0,127}$"), true)
        XCTAssertEqual(types["build_uuid"]?.stringValue?.contains("^[0-9A-F]{32}$"), true)
        let frames = try XCTUnwrap(types["frame_list"]?.stringValue)
        XCTAssertTrue(frames.hasPrefix("1 to \(CrashSignature.maxFrames) "))
        XCTAssertTrue(frames.contains("at most \(AnalyticsSchema.maxFrameListLength) characters"))
        XCTAssertTrue(frames.contains("^[A-Za-z0-9_.$-]{1,64}\\+0x[0-9a-f]{1,12}$"))
        XCTAssertTrue(frames.contains("^[A-Za-z0-9_$.<>-]{1,128}:[0-9]{1,7}$"))
        XCTAssertEqual(types["signal"]?.stringValue?.hasPrefix("integer 1..64"), true)
    }

    /// Versions go as numbers only: a suffix is cut, anything else is null.
    func testVersionsAreNumbersOnly() {
        XCTAssertEqual(AnalyticsSchema.version("2.1.0-preview.3+abc"), "2.1.0")
        XCTAssertEqual(AnalyticsSchema.version("0.14.2+build.7"), "0.14.2")
        XCTAssertNil(AnalyticsSchema.version("v2.1"))
        XCTAssertNil(AnalyticsSchema.version("1.2.3.4.5"))
        XCTAssertNil(AnalyticsSchema.version(nil))
        XCTAssertEqual(AnalyticsSchema.version("2026.11.12"), "2026.11.12")
        XCTAssertEqual(AnalyticsSchema.version("2026.11.1-preview.2"), "2026.11.1")
        XCTAssertEqual(AnalyticsEvent.appCrashed(process: .app, reason: .crash, crashedVersion: "2.0.0-rc1").properties["crashed_version"], .string("2.0.0"))
    }

    /// Each typed event makes properties the schema admits whole: the enums
    /// and the allowlist say the same thing.
    func testEveryTypedEventPassesTheAllowlistUnchanged() throws {
        let samples: [AnalyticsEvent] = [
            .chatFailureShown(kind: .usageLimit, providerKind: .claude, isPool: false, target: .session, sessionClient: .happyAgent),
            .chatFailureShown(kind: .init(wire: "provider_error"), providerKind: .codex, isPool: false, target: .bot, sessionClient: .happyAgent,
                              providerErrorCode: .init(wire: "model_not_found")),
            .chatFailureActionClicked(kind: .rateLimited, action: .switchModel),
            .agentConnectionLost(transport: .direct, code: .unreachable, outcome: .recovered, duration: .from10sTo30s),
            .errorShown(area: .messageSend, code: .offline),
            .appCrashed(process: .app, reason: .hang, crashedVersion: "2.0.0"),
            .mobilePairingFailed(method: .direct, start: .scan, errorCode: .emojiMismatch),
            .signInFailed(method: .happyCloud, errorCode: .rejected, provider: .github),
            .voiceSessionError(errorCode: .connectFailed, duration: nil),
            .paywallError(product: .pro, errorCode: .nothingToRestore),
            .appOpened(isColdStart: true, config: .init(notifications: .granted)),
            .messageSent(.init(source: .chat, target: .bot, sessionClient: .happyAgent, modelFamily: .claudeOpus,
                               modelProviderKind: .claude, effort: .high, botSystemKey: .chiefOfStaff, taskDepth: 1, hasAttachment: true,
                               isSteering: true)),
            .conversationCreated(source: .home, modelFamily: .gpt, modelProviderKind: .codex, effort: .medium),
            .botCreated(source: .home, result: .failed, errorCode: .offline),
            .taskCreated(source: .voice, result: .ok, errorCode: nil),
            .mobilePairingCompleted(method: .relay, start: nil),
            .mobilePairingCancelled(method: .direct, start: .openedLink),
            .teamServerSignedIn,
            .voiceSessionStopped(duration: .from2mTo5m),
            .paywallPresented(product: .pro),
            .paywallPurchased(product: .pro),
            .paywallRestored(product: .pro),
            .paywallCancelled(product: .pro),
            .onboardingGateBlocked(gate: .teammates, reason: .waitingOnOwner),
            .onboardingCompleted(part: .organization, landsOn: .chiefOfStaff, duration: .from5mTo15m),
            .onboardingWayChosen(way: .scanCode, surface: .firstLaunch),
            .onboardingStepViewed(step: .emailCode, surface: .signInAgain, previous: .step(.email)),
            .signInCompleted(method: .happyCloud, isNewAccount: false, surface: .addAccount, provider: .apple),
            .signInStarted(method: .happyCloud, surface: .firstLaunch, provider: .email),
            .signInCancelled(method: .teamServer, surface: .signInAgain),
            .permissionResult(permission: .camera, result: .denied, surface: .qrScan),
            .cloudServerJoinFailed(via: .inviteLink, errorCode: .usedUp),
            .cloudDeliveryChanged(outcome: .pending, duration: .under10s),
            .cloudRecoveryCompleted(duration: .from10sTo30s),
            .cloudSyncFailed(surface: .home),
            .cloudServerCreated(result: .failed, errorCode: .refused, duration: .under10s),
            .cloudServerJoined(via: .inviteLink),
            .cloudWaitlistNoticeShown,
            .cloudWaitlistNoticeOpened,
            .cloudWaitlistNoticeDismissed,
            .onboardingGateViewed(gate: .mobileApp, part: .person, requirement: .optional, previous: .gate(.inference)),
            .onboardingGateCompleted(gate: .inference, part: .organization, outcome: .done, duration: .from30sTo2m, providerKind: .anthropic),
            .inviteCreated(method: .email, role: .owner, surface: .settings),
            .ratingLinkShown, .ratingLinkClicked,
            .screenViewed(.conversation, conversationKind: .chiefOfStaff, previous: .none),
            .accountSwitched(from: .happyRelay, to: .happyCloud),
            .controlUsed(.init(screen: try XCTUnwrap(.init(.screen(.providerAdd))), control: .providerConnect, providerKind: .claude, gate: .inference)),
            .configStarted(.init(action: .accountSwitch, surface: .other, screen: try XCTUnwrap(.init(.screen(.accountSwitcher))))),
            .configEnded(.init(action: .providerConnect, surface: .onboarding, screen: try XCTUnwrap(.init(.gate(.inference))), providerKind: .codex,
                               gate: .inference), result: .failed, errorCode: .invalidCredential, duration: .from10sTo30s),
            .onboardingLeft(.init(.gate(.teammates, part: .organization, isWalkEnded: true), how: .close, duration: .from2mTo5m)),
            .controlUsed(.init(screen: try XCTUnwrap(.init(.step(.interview))), control: .chatStepStart, providerKind: .claude, surface: .firstLaunch, step: .inference)),
            .onboardingChatPromptShown(.init(.init(.options, topic: .teamSize, optionCount: 4, isMultiple: false, hasText: true), index: 2,
                                             wait: .under10s, surface: .firstLaunch, avatar: .happy)),
            .onboardingChatPromptAnswered(.init(.init(.options, topic: .teamSize, optionCount: 4, isMultiple: false, hasText: true),
                                                reply: .option(.team2To99, index: 1), index: 2, duration: .from10sTo30s, surface: .firstLaunch, avatar: .founder)),
            .onboardingChatPromptAnswered(.init(.init(.step, step: .plugins, focus: .github), reply: .stepDone, index: 3, duration: .from30sTo2m, surface: .addAccount)),
            .onboardingChatFailed(.init(.answer, code: .timeout, prompt: .step, step: .paymentMethod, surface: .firstLaunch, avatar: .happy)),
            .onboardingChatCompleted(duration: .from5mTo15m, prompts: 12, surface: .firstLaunch, avatar: .happy),
        ]
        XCTAssertEqual(Set(samples.map(\.name)), Set(AnalyticsSchema.events.keys), "one sample per event")
        let common: [String: JSONValue] = [
            "client": .string("ios"), "app_version": .string("2.0.0"), "flavor": .string("preview"), "os": .string("ios"),
            "os_version": .string("26.1"), "device_class": .string("phone"), "agent_location": .string("remote"),
            "agent_os": .string("mac"), "happy_agent_version": .string("1.4.2"),
            "happy_identity": .string(AnalyticsIdentity.hash("x")), "account_kind": .string("happy_cloud"),
            "connection_hash": .string(AnalyticsIdentity.hash("y")), "member_role": .string("owner"),
        ]
        for event in samples {
            let admitted = try XCTUnwrap(AnalyticsSchema.admit(event.name, event.properties, common: common), event.name)
            XCTAssertEqual(admitted, common.merging(event.properties) { _, own in own }, event.name)
        }
    }
}
