package com.slopus.happy.conversation

/**
 * What a picture, recording or file shown in a conversation, a channel, an
 * artifact, a vault or a computer's file offers besides opening it (iOS's
 * `MediaExportAction`, the same set in the same order): the whole file,
 * never a preview, handed to the share sheet, saved where the phone keeps
 * photos or downloads, a picture put on the clipboard as a picture, or a
 * text file as its text.
 */
enum class MediaExportAction {
    Share,
    SaveToGallery,
    SaveToDownloads,
    CopyImage,
    CopyText,
    ;

    companion object {
        /** Pictures the gallery and other apps' paste can't take as pictures. */
        private val NOT_PICTURES = setOf("image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon")

        /** Types that read as text without being `text/`. */
        private val TEXT_TYPES = setOf(
            "application/json", "application/ld+json", "application/x-ndjson", "application/xml", "application/javascript",
            "application/typescript", "application/x-yaml", "application/yaml", "application/toml", "application/x-sh",
            "application/sql", "application/graphql", "image/svg+xml",
        )

        /** Names that read as text whatever type they came with. */
        private val TEXT_EXTENSIONS = setOf(
            "txt", "text", "md", "markdown", "mdx", "json", "jsonl", "ndjson", "yaml", "yml", "toml", "xml", "csv", "tsv", "log",
            "js", "mjs", "cjs", "jsx", "ts", "tsx", "kt", "kts", "swift", "py", "rb", "go", "rs", "java", "c", "h", "cc", "cpp",
            "hpp", "m", "mm", "cs", "scala", "sh", "bash", "zsh", "fish", "ps1", "html", "htm", "css", "scss", "less", "sql",
            "ini", "cfg", "conf", "env", "diff", "patch", "svg", "gradle", "lua", "dart", "vue", "svelte", "r", "pl", "php",
            "proto", "graphql", "tex", "rst", "adoc",
        )
        private val TEXT_NAMES = setOf("Makefile", "Dockerfile", "LICENSE", "README", "Gemfile", "Procfile")

        /** Whether a file of [mimeType] named [name] reads as text. */
        fun isText(mimeType: String?, name: String? = null): Boolean {
            val type = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
            if (type.startsWith("text/") || type in TEXT_TYPES || type.endsWith("+json") || type.endsWith("+xml")) return true
            val leaf = name?.replace('\\', '/')?.substringAfterLast('/') ?: return false
            return leaf in TEXT_NAMES || leaf.substringAfterLast('.', "").lowercase() in TEXT_EXTENSIONS
        }

        /**
         * What a file of [mimeType] named [name] (or a [video] whose type isn't
         * known) offers, in the order every menu lists them: Share and Save to
         * Downloads always; Save to Gallery for a picture or a recording; Copy
         * Image for a picture; Copy Text for a text file.
         */
        fun offered(mimeType: String?, video: Boolean = false, name: String? = null): List<MediaExportAction> {
            val type = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
            val recording = video || type.startsWith("video/")
            val picture = !recording && type.startsWith("image/") && type !in NOT_PICTURES
            return buildList {
                add(Share)
                if (picture || recording) add(SaveToGallery)
                add(SaveToDownloads)
                if (picture) add(CopyImage)
                if (!picture && !recording && isText(mimeType, name)) add(CopyText)
            }
        }

        /** The folder under the shared storage a saved file goes in: Pictures, Movies or Download, then Happy's own. */
        fun folder(action: MediaExportAction, mimeType: String): String = when {
            action == SaveToDownloads -> "Download/$APP_FOLDER"
            mimeType.startsWith("video/") -> "Movies/$APP_FOLDER"
            else -> "Pictures/$APP_FOLDER"
        }

        const val APP_FOLDER = "Happy"
    }
}
