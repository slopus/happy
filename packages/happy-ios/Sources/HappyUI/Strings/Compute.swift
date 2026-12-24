import Foundation
import HappyCore

extension Strings {
    /// Settings › Compute on Happy Cloud. Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources`
    /// (`computeSources`), worded as Android's Compute screen where both say
    /// the same thing.
    enum Compute {

        static var title: String { L.native_compute_title }
        static var loading: String { L.native_compute_loading }
        static var unknown: String { L.native_compute_unknown }
        static var denied: String { L.native_compute_denied }
        static var missing: String { L.native_compute_missing }
        static var failed: String { L.native_compute_failed }
        static var stale: String { L.native_compute_stale }

        static var computers: String { L.native_compute_computers }
        static var noComputers: String { L.native_compute_noComputers }
        static func computersNote(_ role: ComputeRole) -> String {
            switch role {
            case .manage: L.native_compute_computersNoteManage
            case .use: L.native_compute_computersNoteUse
            case .none: L.native_compute_computersNoteNone
            }
        }
        static var addComputer: String { L.native_compute_addComputer }
        static var remove: String { L.native_compute_remove }
        static func removeTitle(_ agent: String) -> String { L.native_compute_removeTitle(name: agent) }
        static var removeMessage: String { L.native_compute_removeMessage }
        static var actionFailed: String { L.native_compute_actionFailed }

        static var joinRequests: String { L.native_compute_joinRequests }
        static var joinRequestsNote: String {
            L.native_compute_joinRequestsNote
        }
        static var approve: String { L.native_compute_approve }
        static var deny: String { L.native_compute_deny }
        static var anAgent: String { L.native_compute_anAgent }
        /// `computer` nil for one of the reader's computers the list doesn't name.
        static func wantsToJoin(_ computer: String?, _ when: String) -> String {
            guard let computer else { return L.native_compute_wantsToJoinYours(when: when) }
            return L.native_compute_wantsToJoin(computer: computer, when: when)
        }

        static func access(_ access: ComputeAccess) -> String {
            switch access {
            case .shared: L.native_compute_shared
            case .private: L.native_compute_private
            }
        }
        static func accessDescription(_ access: ComputeAccess) -> String {
            switch access {
            case .shared: L.native_compute_sharedDescription
            case .private: L.native_compute_privateDescription
            }
        }
        static var yours: String { L.native_compute_yours }
        static func owner(_ name: String?) -> String {
            guard let name else { return L.native_compute_ownerUnknown }
            return L.native_compute_owner(name: name)
        }
        /// "2 of 8 agents": the noun agrees with `concurrency`.
        static func agents(_ count: Int, of concurrency: Int) -> String {
            return L.native_compute_agents(count: count, total: concurrency)
        }
        /// "2 of 8 agents", or "2 agents · No limit" for a computer without one.
        static func agents(_ count: Int, of node: Computer) -> String {
            guard !node.limited else { return agents(count, of: node.concurrency) }
            return L.native_compute_agentsUnlimited(count: count)
        }
        static var fullAccessOnly: String { L.native_compute_fullAccessOnly }

        static func status(_ status: Computer.Status, full: Bool) -> String {
            switch status {
            case .online: full ? L.native_compute_status_full : L.native_compute_status_online
            case .offline: L.native_compute_status_offline
            case .draining: L.native_compute_status_draining
            case .enrolling: L.native_compute_status_joining
            case .revoked: L.native_compute_status_removed
            }
        }
        /// Systems keep their names in every language.
        static func platform(_ os: String?) -> String? {
            switch os {
            case "macos": "macOS"
            case "linux": "Linux"
            case "windows": "Windows"
            default: os
            }
        }

        // Adding a computer.
        static var create: String { L.native_compute_create }
        static var accessNeedsAdmin: String { L.native_compute_accessNeedsAdmin }
        static var accessLockedHint: String { L.native_compute_accessLockedHint }
        static var noInstall: String { L.native_compute_noInstall }
        static var installTitle: String { L.native_compute_installTitle }
        static func installNote(_ access: ComputeAccess) -> String {
            switch access {
            case .shared: L.native_compute_installShared
            case .private: L.native_compute_installPrivate
            }
        }
        static func expires(_ at: Date, now: Date = Date()) -> String {
            guard at > now else { return L.native_compute_expired }
            let time = at.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(AppLocalization.locale))
            return L.native_compute_expiresAt(time: time)
        }
        static func installFooter(_ install: ComputeInstall, now: Date = Date()) -> String {
            [installNote(install.access), install.notice, L.native_compute_commandNote,
             expires(Date(timeIntervalSince1970: install.expiresAt / 1000), now: now)]
                .compactMap { $0 }.joined(separator: " ")
        }
        /// A command's systems: the shell one's are macOS, Linux or both.
        static func platforms(_ platforms: [ComputePlatform]) -> String {
            switch platforms {
            case [.windows]: L.native_compute_platforms
            case [.macOS]: "macOS"
            case [.linux]: "Linux"
            default: L.native_compute_macOSAndLinux
            }
        }
        static var server: String { L.native_compute_server }
        static var joinToken: String { L.native_compute_joinToken }
        static var copy: String { L.native_compute_copy }
        static var copied: String { L.native_compute_copied }
        static var invalidInstall: String { L.native_compute_invalidInstall }

        // How many agents run at once.
        static var concurrency: String { L.native_compute_concurrency }
        static var concurrencyPrompt: String { L.native_compute_concurrencyPrompt }
        static func concurrencyRange(_ range: ClosedRange<Int>) -> String {
            L.native_compute_concurrencyRange(min: range.lowerBound, max: range.upperBound)
        }
        static func concurrencyValue(_ value: Int, isDefault: Bool) -> String {
            isDefault ? L.native_compute_concurrencyDefault(count: value) : "\(value)"
        }
        /// What the number means, up to `most`.
        static func concurrencyNote(most: Int) -> String {
            L.native_compute_concurrencyNote(max: most)
        }
        /// Adding a computer: the note, and what it runs unless chosen.
        static var concurrencyAddNote: String {
            "\(concurrencyNote(most: ComputeConcurrency.limit)) \(L.native_compute_concurrencyDefaults)"
        }
        static var save: String { Strings.Common.save }
        static var invalidConcurrency: String { L.native_compute_invalidConcurrency }

        // The agents on a computer.
        static var noAgents: String { L.native_compute_noAgents }

        // A computer that can't keep an agent's restricted commands in.
        static var boundaryMissing: String { L.native_compute_boundaryMissing }
        static var boundaryNote: String { L.native_compute_boundaryNote }

        // A computer's facts.
        static var cpu: String { L.native_compute_cpu }
        static var memory: String { L.native_compute_memory }
        static var disk: String { L.native_compute_disk }
        static var lastSeen: String { L.native_compute_lastSeen }
        static var version: String { L.native_compute_version }
        static var operatingSystem: String { L.native_compute_operatingSystem }
        static var shell: String { L.native_compute_shell }
        static var backend: String { L.native_compute_backend }
        static var hostNote: String { L.native_compute_hostNote }
    }
}
