import Foundation
import HappyCore
import HappyWire

/// PostHog's `/flags` for the app's flags (`FeatureFlag.all`: the
/// migration card's, Happy Desktop's two onboarding QRs and the first
/// screen's), all in one request, asked as
/// happy-app's `getFeatureFlag` would but for this install: the same random
/// id analytics sends as `distinct_id`, never an account's. No SDK and
/// nothing captured. Only a build that may send asks, and only while every
/// account here allows analytics.
struct FeatureFlagAsk: Sendable {
    /// PostHog's US host, project 202516, as happy-app and Happy Desktop use.
    static let host = URL(string: "https://us.i.posthog.com")!

    var apiKey: String
    var keys: [String]
    var transport: HTTPTransport

    /// `POST /flags?v=2`, only these flags evaluated. Each key answered is
    /// in the result; one left out keeps its last answer, and nil keeps
    /// every one.
    func fetch(distinctID: String) async -> [String: FlagAnswer]? {
        do {
            let response = try await transport.send(Self.request(apiKey: apiKey, keys: keys, distinctID: distinctID))
            return Self.answer(keys: keys, status: response.status, body: response.body)
        } catch {
            return nil
        }
    }

    static func request(apiKey: String, keys: [String], distinctID: String) -> HTTPRequest {
        let body: JSONValue = .object([
            "api_key": .string(apiKey),
            "distinct_id": .string(distinctID),
            "flag_keys_to_evaluate": .array(keys.map(JSONValue.string)),
        ])
        var components = URLComponents(url: host.appendingPathComponent("flags"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "v", value: "2")]
        return HTTPRequest(
            method: "POST",
            url: components.url!,
            headers: ["Content-Type": "application/json"],
            body: try? JSONEncoder().encode(body)
        )
    }

    /// v2's `flags[key].enabled` and `.variant`, or v1's `featureFlags[key]`
    /// (a variant name is on). A flag missing from a whole answer is off; one missing
    /// because PostHog couldn't compute it is left out, and a refusal is
    /// nil: those keep the last answer.
    static func answer(keys: [String], status: Int, body: Data) -> [String: FlagAnswer]? {
        guard (200..<300).contains(status), let data = try? JSONDecoder().decode(JSONValue.self, from: body) else { return nil }
        let incomplete = data["errorsWhileComputingFlags"] == .bool(true)
        var answers: [String: FlagAnswer] = [:]
        for key in keys {
            if case .object(let flags)? = data["flags"] {
                if let flag = flags[key] {
                    answers[key] = FlagAnswer(isOn: flag["enabled"] == .bool(true), variant: flag["variant"]?.stringValue)
                    continue
                }
            } else if case .object(let flags)? = data["featureFlags"] {
                if let flag = flags[key] {
                    switch flag {
                    case .bool(let on): answers[key] = FlagAnswer(isOn: on)
                    case .string(let variant): answers[key] = FlagAnswer(isOn: !variant.isEmpty, variant: variant)
                    default: answers[key] = false
                    }
                    continue
                }
            } else {
                return nil
            }
            if !incomplete { answers[key] = false }
        }
        return answers
    }
}

extension Analytics {
    /// Info.plist's `HappyPostHogKey`, which Xcode fills from the
    /// `HAPPY_POSTHOG_API_KEY` build setting or environment.
    public nonisolated static let infoKey = "HappyPostHogKey"

    /// The project key built into this app; nil when there is none, as in
    /// a build made without it or by xtool, which leaves `$(…)` as it is.
    public nonisolated static func apiKey(bundle: Bundle = .main) -> String? {
        guard let key = bundle.object(forInfoDictionaryKey: infoKey) as? String else { return nil }
        return validKey(key)
    }

    nonisolated static func validKey(_ key: String) -> String? {
        let key = key.trimmingCharacters(in: .whitespacesAndNewlines)
        return key.isEmpty || key.hasPrefix("$(") ? nil : key
    }

    /// Asks PostHog for this install's flags, one ask at a time (an ask on
    /// its way is the one returned): once
    /// consent allows it, and each time the app comes back. The answers are
    /// kept in memory for this launch, for every account. Nothing is asked
    /// before the accounts' settings are read, nor for an account that opted
    /// out (`accountOptedOut`), nor while anyone here has; an answer that
    /// comes back after an opt-out is dropped.
    @discardableResult
    public func refreshFlags(accountOptedOut: Bool = false) -> Task<Void, Never>? {
        guard let ask = flagAsk, let engine, flags.allSatisfy({ $0.fixedAnswer == nil }), !accountOptedOut,
              consent.isSettled, !consent.isOptedOut else { return nil }
        if let flagAsking { return flagAsking }
        let generation = generation, previous = pending, flags = flags
        let asking = Task { @MainActor [weak self] in
            // An opt-out let go of it already, and a newer ask may be on its way.
            defer { if self?.generation == generation { self?.flagAsking = nil } }
            // After what went to the engine before: the resume that lets it
            // have an install id.
            await previous?.value
            // Consent is checked again right before anything leaves.
            guard let install = await engine.installID, self?.isCurrent(generation) == true else { return }
            let answers = await ask.fetch(distinctID: install)
            guard let self, let answers, isCurrent(generation) else { return }
            for flag in flags {
                if let answer = answers[flag.key] { flag.store(answer) }
            }
        }
        flagAsking = asking
        return asking
    }

    /// Waits for the flags' first answer, at most `limit`: over as soon as
    /// the ask ends, answered or failed, and at once where nothing is
    /// asked (a build without a key, an opt-out). Looked at every frame
    /// or so, as nothing waits here but a new install's first launch.
    public func flagsAnswered(within limit: Duration) async {
        guard flagAsk != nil, engine != nil else { return }
        let deadline = ContinuousClock.now + limit
        // Settling the accounts' settings starts the ask in the same call.
        while !(consent.isSettled && flagAsking == nil), ContinuousClock.now < deadline, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(20))
        }
    }

    /// The flags count their answers only while this build may ask.
    func updateFlags() {
        let answering = flagAsk != nil && engine != nil && consent.isSettled && !consent.isOptedOut
        for flag in flags { flag.isAnswering = answering }
    }
}
