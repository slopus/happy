package com.slopus.happy.conversation

/**
 * What a picture, recording or file shown in a conversation, an artifact,
 * a vault or a computer's file offers besides opening it (iOS's
 * `MediaExport.Action`): the whole file, never a preview, handed to the
 * share sheet, saved where the phone keeps photos or downloads, or a
 * picture put on the clipboard.
 */
enum class MediaExportAction {
    Share,
    SaveToGallery,
    SaveToDownloads,
    CopyImage,
    ;

    companion object {
        /** Pictures the gallery and other apps' paste can't take as pictures. */
        private val NOT_PICTURES = setOf("image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon")

        /**
         * What [mimeType] (or a [video] whose type isn't known) offers, in the
         * order the menu lists them: Share and Save to Downloads always; Save
         * to Gallery for a picture or a recording; Copy Image for a picture.
         */
        fun offered(mimeType: String?, video: Boolean = false): List<MediaExportAction> {
            val type = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
            val recording = video || type.startsWith("video/")
            val picture = !recording && type.startsWith("image/") && type !in NOT_PICTURES
            return buildList {
                add(Share)
                if (picture || recording) add(SaveToGallery)
                add(SaveToDownloads)
                if (picture) add(CopyImage)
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
