import Foundation

// The composer's "+" menu, as Telegram's attachment menu says it.
extension Strings {
    public enum AttachMenu {
        /// Telegram's `Attachment.Gallery` and `Attachment.File`.
        public static var gallery: String { L.native_attachMenu_gallery }
        public static var files: String { L.native_attachMenu_files }
        public static var recents: String { L.native_attachMenu_recents }
        public static var camera: String { L.native_attachMenu_camera }
        public static var cameraHint: String { L.native_attachMenu_cameraHint }
        /// Telegram's "Select from Files" and "Select from Gallery".
        public static var selectFromFiles: String { L.native_attachMenu_selectFromFiles }
        public static var selectPhotos: String { L.native_attachMenu_selectPhotos }
        /// No library: Telegram's `Attachment_MediaAccessTitle`, then why,
        /// then the system's picker under it.
        public static var accessTitle: String { L.native_attachMenu_accessTitle }
        public static var accessText: String { L.native_attachMenu_accessText }
        public static var choosePhotos: String { L.native_attachMenu_choosePhotos }
        public static var openSettings: String { L.native_attachMenu_openSettings }
        public static var openCamera: String { L.native_attachMenu_openCamera }
        /// The picked count over the grid, as VoiceOver reads it.
        public static func picked(_ count: Int) -> String { L.native_attachMenu_picked(count: count) }
        /// A picture's other action: Telegram opens it, the circle picks it.
        public static var preview: String { L.native_attachMenu_preview }
        /// The preview's check, which puts the picks in the message.
        public static var add: String { L.native_library_add }
        /// The picked count at the top right, which puts them in the
        /// message rather than sending them.
        public static var confirmHint: String { L.native_attachMenu_confirmHint }
        /// Telegram's question before a pull or a tap outside drops the picks
        /// (`Attachment.CancelSelectionAlert*`).
        public static var cancelSelection: String { L.native_attachMenu_cancelSelection }
        public static var cancelSelectionYes: String { L.native_attachMenu_cancelSelectionYes }
        public static var cancelSelectionNo: String { L.native_attachMenu_cancelSelectionNo }
        /// The title's albums (`MediaGroupsContextMenuContent`).
        public static var albums: String { L.native_attachMenu_albums }
    }

    /// A sending picture's or video's ring, as VoiceOver reads it.
    public enum Upload {
        public static var waiting: String { L.native_upload_waiting }
        public static func uploading(_ percent: Int) -> String { L.native_upload_uploading(percent: percent) }
        public static var failed: String { L.native_upload_failed }
        public static var cancel: String { L.native_upload_cancel }
    }
}
