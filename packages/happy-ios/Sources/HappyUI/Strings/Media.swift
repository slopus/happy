import Foundation
import HappyCore

// Media kept on this phone: the ring's and badge's spoken states, and
// Settings' Data and Storage page. Telegram's wording, as happy-app has
// none of its own for these.

extension Strings {
    public enum Download {
        public static func size(_ text: String) -> String { L.native_download_size(text: text) }
        public static var notDownloaded: String { L.native_download_notDownloaded }
        public static func downloading(_ percent: Int) -> String { L.native_download_downloading(percent: percent) }
        public static var waiting: String { L.native_download_waiting }
        public static func paused(_ percent: Int) -> String { L.native_download_paused(percent: percent) }
        public static var failed: String { L.native_download_failed }
        public static var pause: String { L.native_download_pause }
        public static var resume: String { L.native_download_resume }
    }

    public enum DataStorage {
        public static var title: String { L.native_dataStorage_title }
        public static var subtitle: String { L.native_dataStorage_subtitle }
        public static var storage: String { L.native_dataStorage_storage }
        public static var storageUsage: String { L.native_dataStorage_storageUsage }
        public static var calculating: String { L.native_dataStorage_calculating }
        public static var clearMedia: String { L.native_dataStorage_clearMedia }
        public static var clearMediaFooter: String { L.native_dataStorage_clearMediaFooter }
        public static func clearConfirm(_ size: String) -> String { L.native_dataStorage_clearConfirm(size: size) }
        public static var clear: String { L.native_dataStorage_clear }
        public static var autoDownload: String { L.native_dataStorage_autoDownload }
        public static var autoDownloadFooter: String { L.native_dataStorage_autoDownloadFooter }
        public static var photos: String { L.native_dataStorage_photos }
        public static var videos: String { L.native_dataStorage_videos }
        public static var files: String { L.native_dataStorage_files }
        public static var limit: String { L.native_dataStorage_limit }
        public static func limitValue(_ bytes: Int) -> String { MediaSizeText.size(bytes) }
        public static var off: String { L.native_dataStorage_off }
    }
}

extension Strings {
    /// A picture, recording or file as a file of its own: the viewer's
    /// Share menu and a held tile's (`MediaExport`).
    public enum MediaExport {
        public static var share: String { L.native_mediaExport_share }
        public static var saveToPhotos: String { L.native_mediaExport_saveToPhotos }
        public static var saveToFiles: String { L.native_mediaExport_saveToFiles }
        public static var copyImage: String { L.native_mediaExport_copyImage }
        public static var copyText: String { L.native_mediaExport_copyText }
        public static var copiedText: String { L.native_mediaExport_copiedText }
        /// The bar's share glyph, for VoiceOver.
        public static var actions: String { L.native_mediaExport_actions }
        public static var savedToPhotos: String { L.native_mediaExport_savedToPhotos }
        public static var copied: String { L.native_mediaExport_copied }
        public static var readFailed: String { L.native_mediaExport_readFailed }
        public static var saveFailed: String { L.native_mediaExport_saveFailed }
        public static var copyFailed: String { L.native_mediaExport_copyFailed }
        public static var photosDenied: String { L.native_mediaExport_photosDenied }
        public static var photosDeniedBody: String { L.native_mediaExport_photosDeniedBody }
        public static var openSettings: String { L.native_mediaExport_openSettings }
        public static let ok = "OK"
    }
}
