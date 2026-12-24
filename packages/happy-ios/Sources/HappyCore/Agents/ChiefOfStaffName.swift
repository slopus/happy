import Foundation

/// The name a server's Chief of Staff goes by (such as "Happy"), which the
/// screens say wherever they would say "Chief of Staff": the bootstrap's
/// `chiefOfStaff`, renamed by its `bot.updated`, and kept on this phone per
/// connection, so screens shown before the bootstrap comes say it too.
public enum ChiefOfStaffName {
    /// The system key of the Chief of Staff's bot.
    public static let systemKey = "chief_of_staff"

    private static let keptKey = "happy.cloud.chiefOfStaffNames.v1"

    /// A name worth showing: trimmed, nil when blank.
    public static func shown(_ name: String?) -> String? {
        guard let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return name
    }

    /// The name last heard for this connection; nil before any was.
    public static func kept(for connection: String, defaults: UserDefaults = .standard) -> String? {
        shown((defaults.dictionary(forKey: keptKey) as? [String: String])?[connection])
    }

    /// Keeps `name` for this connection; a blank one is not kept.
    public static func keep(_ name: String?, for connection: String, defaults: UserDefaults = .standard) {
        guard let name = shown(name) else { return }
        var kept = defaults.dictionary(forKey: keptKey) as? [String: String] ?? [:]
        guard kept[connection] != name else { return }
        kept[connection] = name
        defaults.set(kept, forKey: keptKey)
    }

    /// Forgets this connection's name, as at sign-out.
    public static func forget(_ connection: String, defaults: UserDefaults = .standard) {
        guard var kept = defaults.dictionary(forKey: keptKey) as? [String: String], kept[connection] != nil else { return }
        kept[connection] = nil
        defaults.set(kept, forKey: keptKey)
    }
}
