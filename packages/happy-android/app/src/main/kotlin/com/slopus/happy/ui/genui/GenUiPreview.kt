package com.slopus.happy.ui.genui

import androidx.compose.runtime.Composable
import com.slopus.happy.conversation.ViewerItem
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.genui.ViewerRef
import com.slopus.happy.ui.conversation.PictureViewer
import com.slopus.happy.ui.conversation.ViewerSource

/** Keep the selected occurrence, even when a file repeats or the host lacks an earlier picture. */
internal inline fun <T : Any> RenderDocument.viewerPages(
    ref: ViewerRef,
    resolve: (com.slopus.happy.genui.ViewerItem) -> T?,
): Pair<List<T>, Int>? {
    val group = viewers[ref.group] ?: return null
    var start = -1
    val pages = buildList {
        group.forEachIndexed { index, picture ->
            val page = resolve(picture) ?: return@forEachIndexed
            if (index == ref.index) start = size
            add(page)
        }
    }
    return if (start < 0) null else pages to start
}

/** One open card gallery. Only the host maps a displayed file to its media and reads its bytes. */
internal class GenUiPreview private constructor(
    private val pages: List<ViewerItem>,
    private val index: Int,
    private val files: Map<String, String>,
    private val host: GenUiHost,
    private val tapped: ByteArray?,
) : ViewerSource {
    override fun cached(key: String): ByteArray? = if (key == pages[index].key) tapped else null
    override suspend fun bytes(key: String): ByteArray? = files[key]?.let { host.load(it) }

    @Composable
    fun Show(onClose: () -> Unit) = PictureViewer(pages, index, this, onClose = onClose)

    companion object {
        fun open(scope: GenUiScope, ref: ViewerRef, image: String, bytes: ByteArray?): GenUiPreview? {
            val files = mutableMapOf<String, String>()
            val (pages, index) = scope.document.viewerPages(ref) { picture ->
                val key = scope.host.key(picture.file) ?: return@viewerPages null
                files[key] = picture.file
                ViewerItem(
                    key, picture.caption ?: picture.alt, width = picture.width.toFloat(), height = picture.height.toFloat(),
                    thumbhash = picture.thumbhash, animated = scope.host.animated(picture.file),
                )
            } ?: return null
            return GenUiPreview(pages, index, files, scope.host, bytes.takeIf { files[pages[index].key] == image })
        }
    }
}
