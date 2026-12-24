import HappyCore

extension Strings {
    /// The chat's controls and facts that moved from its header to its
    /// profile, in iOS's own words (happy-app has no keys for them).
    enum ChatActions {
        static var permissionMode: String { L.native_chatActions_permissionMode }
        static var branch: String { L.native_chatActions_branch }
    }
}
