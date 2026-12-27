import HappyCore

extension Strings {
    /// An automation's screen: its chat and its canvas, switched in the header.
    enum Automata {
        static var showCanvas: String { L.native_automations_showCanvas }
        static var showChat: String { L.native_automations_showChat }
        /// The switch's value while a widget on the canvas waits on the person, and that widget's.
        static var needsInput: String { L.native_automations_needsInput }
        static var recenter: String { L.native_automations_recenter }
        /// In a widget of a kind this version doesn't know.
        static var updateToSee: String { L.native_automations_updateToSee }
        /// In the composer's place in an archived one's chat.
        static var archived: String { L.native_automations_archived }
        static var restricted: String { L.native_automations_restricted }
        static var log: String { L.native_pipelines_log }
        static var open: String { L.native_artifacts_open }
        static var dismiss: String { L.native_todos_dismiss }
    }
}
