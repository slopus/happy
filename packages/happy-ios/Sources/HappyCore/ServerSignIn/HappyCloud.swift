import Foundation
import HappyWire

/// Happy Cloud: one Happy Cloud account, signed in at
/// `auth.happy.engineering` and kept by the cluster at `api.<base>`, and
/// the servers it belongs to, each a team server at `<name>.<base>`. All
/// are compiled into the app. Cloud servers are the only ones added without
/// a scanned code: the app builds their addresses from its own base and a
/// name the accounts service listed, never from anything typed, pasted or
/// opened from a link. A server's installation is recorded from health
/// after sign-in, without a comparison (docs/SERVER-SIGN-IN.md, "Happy
/// Cloud").
public enum HappyCloud {
    /// The domain every cloud server is under. Change it here only.
    public static var base: String { stand(in: "HappyCloudBase") ?? "happy-clusters.com" }
    public static let name = "Happy Cloud"
    /// The accounts service, on its own domain: sign-in only. It turns a
    /// sign-in with Apple, Google, GitHub or an emailed code into a
    /// five-minute identity token for the cluster, and nothing else.
    /// Change it here only.
    public static var accounts: String { stand(in: "HappyCloudAccounts") ?? "https://auth.happy.engineering" }
    /// The cluster's API: the account's session, its servers and invites,
    /// and every token after sign-in, refreshed and revoked here.
    public static var api: String { stand(in: "HappyCloudAPI") ?? "https://api.\(base)" }
    /// The web app, where a server's settings the phone has no page for
    /// are: `acme`'s under `https://acme.<web>/#/settings/`. Invite links
    /// point at its `/join` and nowhere else (`CloudInviteLink`), so it is
    /// the app's associated domain. Change it here and in the entitlements
    /// only.
    public static var web: String { stand(in: "HappyCloudWeb") ?? "happybases.com" }

    private static let standInKeys = ["HappyCloudAccounts", "HappyCloudAPI", "HappyCloudBase", "HappyCloudWeb"]

    /// A debug build's stand-ins for the above, for a scratch deployment:
    /// launched once with `-HappyCloudAccounts <origin>` (and
    /// `-HappyCloudAPI`, `-HappyCloudBase`, `-HappyCloudWeb`), kept here
    /// at launch for later launches, such as one from an invite link; an
    /// empty value forgets one. Other builds have none.
    public static func keepStandIns() {
        #if DEBUG
        let defaults = UserDefaults.standard
        let given = defaults.volatileDomain(forName: UserDefaults.argumentDomain)
        for key in standInKeys {
            guard let value = given[key] as? String else { continue }
            defaults.set(value.isEmpty ? nil : value, forKey: key)
        }
        #endif
    }

    private static func stand(in key: String) -> String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: key).flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }

    /// How a cloud server's own sign-in is described: on the cluster's API,
    /// for the server (what `/v0/authentication` advertises). The app gets
    /// its tokens from the API's `POST /v1/servers/:id/token` instead of the
    /// browser, and refreshes them at its `/token`.
    public static func method(server: String) -> OAuthMethod {
        OAuthMethod(id: "jwt", name: name, authorizationUrl: api + "/authorize", tokenUrl: api + "/token",
                    refreshUrl: api + "/token", clientId: "happy", scope: "happy", resource: server + "/")
    }

    /// Whether the app shows Happy Cloud's ways in (the Connect choice,
    /// from Start or the account menu). It only hides them: a Cloud flow
    /// reached anyway (a server's Sign In, an invite link, a settings link)
    /// opens and works, and signing out stays. Offered when any of these
    /// says so: the build's default (`isOfferedByDefault`), PostHog's
    /// `happy-cloud-onboarding` flag for this install (`flag`, in memory for
    /// the launch, off while analytics is), or this phone's own override,
    /// which ten taps on the first screen turn on (`turnOnFromStart`). Settings'
    /// switch, in developer mode, writes that override either way, and its
    /// off wins over the other two. Never an account's or a server's. Kept
    /// only once the switch or the taps turn it, so a phone that never does
    /// follows each build's default. Servers already on the phone keep
    /// working either way.
    @MainActor
    public static func isOffered(in variant: AppVariant, defaults: UserDefaults = .standard, flag: FeatureFlag = .cloudOnboarding) -> Bool {
        defaults.object(forKey: offeredKey) as? Bool ?? (isOfferedByDefault(in: variant) || flag.isOn(optedOut: false))
    }

    /// Until the switch is turned: on in development and preview builds,
    /// off in the App Store app.
    public static func isOfferedByDefault(in variant: AppVariant) -> Bool { variant != .production }

    /// The switch's own change. Off also clears what the first screen's
    /// taps turned on: they wrote the same override.
    public static func setOffered(_ on: Bool, defaults: UserDefaults = .standard) {
        defaults.set(on, forKey: offeredKey)
    }

    /// Ten taps on the first screen while Happy Cloud isn't offered: on
    /// from now on, on this phone, until Settings' switch turns it off.
    public static func turnOnFromStart(defaults: UserDefaults = .standard) {
        setOffered(true, defaults: defaults)
    }

    static let offeredKey = "happy-cloud"

    /// The origin of the server called `name`.
    public static func server(named name: String) -> String { "https://\(name).\(base)" }

    /// The server's name when `server` is a cloud server's origin.
    public static func serverName(_ server: String?) -> String? {
        guard let server, server.hasPrefix("https://"), server.hasSuffix(".\(base)") else { return nil }
        let name = String(server.dropFirst("https://".count).dropLast(base.count + 1))
        return isValidName(name) ? name : nil
    }

    /// How a cloud server's address is shown: like a username, `@acme`.
    /// The domain isn't final, so people never see it.
    public static func handle(_ name: String) -> String { "@" + name }

    /// `server`'s handle when it is a cloud server.
    public static func handle(server: String?) -> String? { serverName(server).map(handle) }

    public static func isCloud(_ server: String?) -> Bool { serverName(server) != nil }

    /// `page` of the cloud server at `server`'s settings in the web app;
    /// nil for a server that isn't a cloud server.
    public static func webSettings(server: String?, page: HappyLink.SettingsPage) -> URL? {
        serverName(server).flatMap { URL(string: "https://\($0).\(web)/#/settings/\(page.rawValue)") }
    }

    /// The connection already signed in to `server`, if there is one.
    public static func connection(to server: String, in connections: [AgentConnection]) -> AgentConnection? {
        connections.first { $0.server == server }
    }

    static let reserved: Set<String> = ["accounts", "api", "www", "auth", "admin", "app", "cloud", "mail", "status", "docs", "help"]

    /// A server name the accounts service could accept (ACCOUNTS.md):
    /// 3–32 of `a-z0-9-`, no `-` at either end, not reserved.
    public static func isValidName(_ name: String) -> Bool {
        (3...32).contains(name.count) && !name.hasPrefix("-") && !name.hasSuffix("-") && !reserved.contains(name)
            && name.unicodeScalars.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" }
    }
}
