import Foundation
import HappyCore

extension Strings {
    /// The agent composer's slash commands: what a row says of a command's
    /// kind, and why one didn't run. This app's own words, in every language
    /// (`TranslationCatalog.nativeSources`).
    public enum SlashCommands {
        /// A row's tag: the kinds the app knows, in the person's language;
        /// any other as the computer named it, capitalized as they are.
        public static func kind(_ kind: String) -> String {
            switch kind {
            case "skill": L.native_slashCommands_kindSkill
            case "compaction": L.native_slashCommands_kindCompaction
            default: kind.prefix(1).uppercased() + kind.dropFirst()
            }
        }

        public static func unavailable(_ name: String) -> String {
            L.native_slashCommands_unavailable(name: name)
        }

        public static func busy(_ name: String) -> String {
            L.native_slashCommands_busy(name: name)
        }

        public static func unreachable(_ name: String) -> String {
            L.native_slashCommands_unreachable(name: name)
        }

        public static func refused(_ name: String) -> String {
            L.native_slashCommands_refused(name: name)
        }

        public static func notSaved(_ name: String) -> String {
            L.native_slashCommands_notSaved(name: name)
        }

        /// Why `outcome` stopped the command; nil when it ran.
        public static func problem(_ outcome: SlashCommandOutcome, name: String) -> String? {
            switch outcome {
            case .accepted: nil
            case .unavailable: unavailable(name)
            case .busy: busy(name)
            case .unreachable: unreachable(name)
            case .refused: refused(name)
            case .notSaved: notSaved(name)
            }
        }
    }
}
