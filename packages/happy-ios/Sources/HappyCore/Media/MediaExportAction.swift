import Foundation

/// What a picture, recording or file shown in a conversation, a channel, an
/// artifact, a vault or a computer's file offers besides opening it: the
/// whole file, never a preview, handed to the share sheet, saved to Photos
/// or Files, a picture put on the clipboard as a picture, or a text file
/// as its text. Android's `MediaExportAction` offers the same set in the
/// same order, with Gallery and Downloads for Photos and Files.
public enum MediaExportAction: String, CaseIterable, Sendable {
    case share
    case saveToPhotos
    case saveToFiles
    case copyImage
    case copyText

    /// Pictures Photos and other apps' paste can't take as pictures.
    private static let notPictures: Set<String> = ["image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon"]

    /// Types that read as text without being `text/`.
    private static let textTypes: Set<String> = [
        "application/json", "application/ld+json", "application/x-ndjson", "application/xml", "application/javascript",
        "application/typescript", "application/x-yaml", "application/yaml", "application/toml", "application/x-sh",
        "application/sql", "application/graphql", "image/svg+xml",
    ]

    /// Names that read as text whatever type they came with.
    private static let textExtensions: Set<String> = [
        "txt", "text", "md", "markdown", "mdx", "json", "jsonl", "ndjson", "yaml", "yml", "toml", "xml", "csv", "tsv", "log",
        "js", "mjs", "cjs", "jsx", "ts", "tsx", "kt", "kts", "swift", "py", "rb", "go", "rs", "java", "c", "h", "cc", "cpp",
        "hpp", "m", "mm", "cs", "scala", "sh", "bash", "zsh", "fish", "ps1", "html", "htm", "css", "scss", "less", "sql",
        "ini", "cfg", "conf", "env", "diff", "patch", "svg", "gradle", "lua", "dart", "vue", "svelte", "r", "pl", "php",
        "proto", "graphql", "tex", "rst", "adoc",
    ]
    private static let textNames: Set<String> = ["Makefile", "Dockerfile", "LICENSE", "README", "Gemfile", "Procfile"]

    private static func normalized(_ mimeType: String?) -> String {
        (mimeType ?? "").split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
    }

    /// Whether a file of `mimeType` named `name` reads as text.
    public static func isText(mimeType: String?, name: String? = nil) -> Bool {
        let type = normalized(mimeType)
        if type.hasPrefix("text/") || textTypes.contains(type) || type.hasSuffix("+json") || type.hasSuffix("+xml") { return true }
        guard let name else { return false }
        let leaf = name.replacingOccurrences(of: "\\", with: "/").split(separator: "/").last.map(String.init) ?? name
        if textNames.contains(leaf) { return true }
        guard let dot = leaf.lastIndex(of: "."), dot != leaf.startIndex else { return false }
        return textExtensions.contains(leaf[leaf.index(after: dot)...].lowercased())
    }

    /// What a file of `mimeType` named `name` (or a `video` whose type
    /// isn't known) offers, in the order every menu lists them: Share and
    /// Save to Files always; Save to Photos for a picture or a recording;
    /// Copy Image for a picture; Copy Text for a text file.
    public static func offered(mimeType: String?, video: Bool = false, name: String? = nil) -> [MediaExportAction] {
        let type = normalized(mimeType)
        let recording = video || type.hasPrefix("video/")
        let picture = !recording && type.hasPrefix("image/") && !notPictures.contains(type)
        var actions: [MediaExportAction] = [.share]
        if picture || recording { actions.append(.saveToPhotos) }
        actions.append(.saveToFiles)
        if picture { actions.append(.copyImage) }
        if !picture, !recording, isText(mimeType: mimeType, name: name) { actions.append(.copyText) }
        return actions
    }
}
