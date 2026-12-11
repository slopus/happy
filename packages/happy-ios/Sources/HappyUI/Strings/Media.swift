import Foundation
import HappyCore

// Media kept on this phone: the ring's and badge's spoken states, and
// Settings' Data and Storage page. Telegram's wording, as happy-app has
// none of its own for these.

extension Strings {
    public enum Download {
        public static func size(_ text: String) -> String { "not downloaded, \(text), double-tap to download" }
        public static let notDownloaded = "not downloaded, double-tap to download"
        public static func downloading(_ percent: Int) -> String { "downloading, \(percent)%" }
        public static let waiting = "downloading"
        public static func paused(_ percent: Int) -> String { "paused at \(percent)%, double-tap to resume" }
        public static let failed = "download failed, double-tap to retry"
        public static let pause = "Pause download"
        public static let resume = "Download"
    }

    public enum DataStorage {
        public static let title = "Data and Storage"
        public static let subtitle = "Storage used, automatic media download"
        public static let storage = "Storage"
        public static let storageUsage = "Storage Usage"
        public static let calculating = "Calculating…"
        public static let clearMedia = "Clear Media"
        public static let clearMediaFooter = "Photos, videos and files are kept on this iPhone for good, so they open without the network. Clearing them frees the space; anything cleared is downloaded again when it is opened."
        public static func clearConfirm(_ size: String) -> String { "Clear \(size) of media from this iPhone? It is downloaded again when opened." }
        public static let clear = "Clear"
        public static let autoDownload = "Automatic Media Download"
        public static let autoDownloadFooter = "Media up to the size limit downloads by itself as it appears in a chat, so it is here offline. The same on Wi-Fi and cellular."
        public static let photos = "Photos"
        public static let videos = "Videos"
        public static let files = "Files"
        public static let limit = "Up To"
        public static func limitValue(_ bytes: Int) -> String { MediaSizeText.size(bytes) }
        public static let off = "Off"
    }
}

extension Strings {
    /// A picture, recording or file as a file of its own: the viewer's
    /// Share menu and a held tile's (`MediaExport`).
    public enum MediaExport {
        public static let share = "Share…"
        public static let saveToPhotos = "Save to Photos"
        public static let saveToFiles = "Save to Files"
        public static let copyImage = "Copy Image"
        public static let copyText = "Copy Text"
        public static let copiedText = "Text copied"
        /// The bar's share glyph, for VoiceOver.
        public static let actions = "Share and save"
        public static let savedToPhotos = "Saved to Photos"
        public static let copied = "Image copied"
        public static let readFailed = "Couldn’t get the file. Try again."
        public static let saveFailed = "Couldn’t save it to Photos."
        public static let copyFailed = "Couldn’t copy the image."
        public static let photosDenied = "Happy can’t save to Photos"
        public static let photosDeniedBody = "Allow Happy to add photos in Settings."
        public static let openSettings = "Open Settings"
        public static let ok = "OK"
    }
}
