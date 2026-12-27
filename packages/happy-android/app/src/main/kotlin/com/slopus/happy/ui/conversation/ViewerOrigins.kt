package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.GlobalPositionAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.node.requireDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.conversation.PictureViewing
import kotlinx.coroutines.CompletableDeferred

/**
 * Where each thumbnail the viewer opens from sits on the screen, by the
 * viewer's key (Telegram's PhotoViewer asks its `PhotoViewerProvider` for
 * the `PlaceProviderObject` of the photo it shows). The viewer flies its
 * picture out of the thumbnail and back into it, and while it shows one the
 * thumbnail under it is [hidden], so the picture isn't there twice.
 * Positions are read as they are laid out, not as state: only the viewer's
 * opening and closing read them.
 */
@Stable
class ViewerOrigins {
    /** A thumbnail's bounds on the screen and its corners, in px. */
    data class Origin(val bounds: PictureViewing.Box, val radius: Float)

    /** By key, each thumbnail on it: a picture may show twice, the latest placed last. */
    private val placed = HashMap<String, LinkedHashMap<Any, Origin>>()
    /** The thumbnail tapped of a key's. */
    private var opened: Pair<String, Any>? = null
    private val awaited = HashMap<String, CompletableDeferred<Unit>>()

    /** The thumbnail the viewer is showing, drawn as nothing meanwhile. */
    var hidden by mutableStateOf<String?>(null)

    /** Where [key]'s thumbnail is: the one tapped, else the last placed. */
    operator fun get(key: String): Origin? = synchronized(placed) { chosen(key)?.let { placed[key]?.get(it) } }

    /** The viewer opens on [key] from its thumbnail [place]. */
    fun opening(key: String, place: Any) = synchronized(placed) { opened = key to place }

    /** The viewer is gone: a thumbnail tapped before says nothing of where the next one opens. */
    fun closed() = synchronized(placed) { opened = null }

    private fun chosen(key: String): Any? = placed[key]?.let { places -> opened?.takeIf { it.first == key && it.second in places }?.second ?: places.keys.lastOrNull() }

    /** Whether [place] is the one of [key]'s thumbnails the viewer flies from and back into. */
    internal fun isChosen(key: String, place: Any): Boolean = synchronized(placed) { chosen(key).let { it == null || it === place } }

    internal fun place(key: String, place: Any, origin: Origin) = synchronized(placed) { placed.getOrPut(key) { LinkedHashMap() }[place] = origin }

    internal fun forget(key: String, place: Any) = synchronized(placed) {
        val places = placed[key] ?: return@synchronized
        places.remove(place)
        if (places.isEmpty()) placed.remove(key)
    }

    /** Done once the thumbnail on [key] has drawn itself again: the viewer goes only then, so it never leaves a hole. */
    fun drawn(key: String): CompletableDeferred<Unit> = synchronized(awaited) { awaited.getOrPut(key) { CompletableDeferred() } }

    internal fun drew(key: String) {
        synchronized(awaited) { awaited.remove(key) }?.complete(Unit)
    }

    companion object {
        /** The app's one: keys name their conversation, artifact or gallery, so they don't meet. */
        val Shared = ViewerOrigins()
    }
}

/** This thumbnail opens the viewer on [key]: the viewer flies from it and back into it ([ViewerOrigins]). */
fun Modifier.viewerOrigin(key: String, radius: Dp = 0.dp, place: Any? = null): Modifier =
    this.then(ViewerOriginElement(key, radius, place))

/** Says where its thumbnail is as it is laid out, forgets it once the thumbnail is gone, not as it recomposes, and draws nothing while it is [ViewerOrigins.hidden]. */
private data class ViewerOriginElement(val key: String, val radius: Dp, val place: Any?) : ModifierNodeElement<ViewerOriginNode>() {
    override fun create() = ViewerOriginNode(key, radius, place)

    override fun update(node: ViewerOriginNode) {
        if (node.key != key || node.place !== place) node.forget()
        node.key = key
        node.place = place
        node.radius = radius
        node.invalidateDraw()
    }
}

private class ViewerOriginNode(var key: String, var radius: Dp, var place: Any?) : Modifier.Node(), GlobalPositionAwareModifierNode, DrawModifierNode {
    private val origins = ViewerOrigins.Shared
    private val at: Any get() = place ?: this

    override fun ContentDrawScope.draw() {
        val chosen = origins.isChosen(key, at)
        if (origins.hidden == key && chosen) return
        drawContent()
        if (chosen) origins.drew(key)
    }

    override fun onGloballyPositioned(coordinates: LayoutCoordinates) {
        if (!coordinates.isAttached) return
        val at = coordinates.positionOnScreen()
        val corner = with(requireDensity()) { radius.toPx() }
        origins.place(key, this.at, ViewerOrigins.Origin(PictureViewing.Box(at.x, at.y, coordinates.size.width.toFloat(), coordinates.size.height.toFloat()), corner))
    }

    fun forget() {
        if (isAttached) origins.forget(key, at)
    }

    override fun onDetach() {
        origins.forget(key, at)
    }
}
