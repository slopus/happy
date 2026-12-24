package com.slopus.happy.ui.files

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import com.slopus.happy.R
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.themedWebView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.io.ByteArrayInputStream
import java.text.NumberFormat

/**
 * desktop modelFormat.ts: the 3D formats the viewer draws, by the parser
 * that reads them. A file's name is the only thing that says it is a model;
 * past this, the format is carried explicitly.
 */
object ModelFormats {
    private val EXTENSION_FORMAT = mapOf(
        "3ds" to "3ds", "3mf" to "3mf", "amf" to "amf", "brep" to "brep", "dae" to "dae", "fbx" to "fbx",
        "gcode" to "gcode", "glb" to "glb", "gltf" to "gltf", "iges" to "iges", "igs" to "iges", "kmz" to "kmz",
        "lwo" to "lwo", "obj" to "obj", "pcd" to "pcd", "ply" to "ply", "step" to "step", "stl" to "stl",
        "stp" to "step", "usd" to "usd", "usda" to "usd", "usdc" to "usd", "usdz" to "usdz", "vox" to "vox",
        "vtk" to "vtk", "vtp" to "vtk", "wrl" to "wrl", "xyz" to "xyz",
    )

    /** Every extension the viewer opens. */
    val extensions: Set<String> = EXTENSION_FORMAT.keys

    /** The most of a model read whole to show it; past this it is a file to save or open elsewhere. */
    const val LIMIT = 100L * 1024 * 1024

    /** The format [path] names, or null when it is not a model the viewer reads. */
    fun of(path: String): String? {
        val name = path.substringAfterLast('/').lowercase()
        val dot = name.lastIndexOf('.')
        return if (dot > 0) EXTENSION_FORMAT[name.substring(dot + 1)] else null
    }

    /** The `model/` media types the viewer reads ([ofMimeType]); `model/mtl` is an OBJ's materials, not a model. */
    private val MIME_FORMAT = mapOf(
        "3mf" to "3mf", "gltf-binary" to "glb", "gltf+json" to "gltf", "iges" to "iges", "obj" to "obj",
        "step" to "step", "stl" to "stl", "vnd.collada+xml" to "dae", "vnd.usdz+zip" to "usdz", "vrml" to "wrl",
    )

    /** The format a `model/` [mimeType] names (`model/x-stl` as `model/stl`), or null for any other. */
    fun ofMimeType(mimeType: String): String? {
        val type = mimeType.substringBefore(';').trim().lowercase()
        if (!type.startsWith("model/")) return null
        val subtype = type.removePrefix("model/")
        return MIME_FORMAT[subtype] ?: MIME_FORMAT[subtype.removePrefix("x-")] ?: EXTENSION_FORMAT[subtype.removePrefix("x-")]
    }

    /** A presented file's format: its name's, else its `model/` media type's, so a model with an odd name still opens. */
    fun of(name: String, mimeType: String): String? = of(name) ?: ofMimeType(mimeType)
}

/** desktop FilePreview's `model` kind: a 3D model the viewer draws ([ModelViewer]). */
fun isModelPath(path: String): Boolean = ModelFormats.of(path) != null

/** What the model's surfaces are drawn with (desktop modelLook.ts). */
enum class ModelSurface(val wire: String, @StringRes val label: Int) {
    Original("original", R.string.model_surface_original),
    Clay("clay", R.string.model_surface_clay),
    Wireframe("wireframe", R.string.model_surface_wireframe),
    Normals("normals", R.string.model_surface_normals),
}

/** Where the light comes from. */
enum class ModelLighting(val wire: String, @StringRes val label: Int) {
    Studio("studio", R.string.model_lighting_studio),
    Soft("soft", R.string.model_lighting_soft),
    Dramatic("dramatic", R.string.model_lighting_dramatic),
    Rim("rim", R.string.model_lighting_rim),
    Headlight("headlight", R.string.model_lighting_headlight),
}

/** What surrounds the model, and is reflected in it; `theme` is the app's own ground ("None"). */
enum class ModelBackdrop(val wire: String, @StringRes val label: Int) {
    Theme("theme", R.string.model_backdrop_none),
    Studio("studio", R.string.model_backdrop_studio),
    Sky("sky", R.string.model_backdrop_sky),
    Sunset("sunset", R.string.model_backdrop_sunset),
    Dusk("dusk", R.string.model_backdrop_dusk),
    Paper("paper", R.string.model_backdrop_paper),
}

/** How a model is shown: desktop's `ModelLook`, sent to the page as it is. */
@Immutable
data class ModelLook(
    val surface: ModelSurface = ModelSurface.Original,
    val lighting: ModelLighting = ModelLighting.Studio,
    val backdrop: ModelBackdrop = ModelBackdrop.Theme,
    /** The model turns on its own, as on a turntable. */
    val turntable: Boolean = false,
    /** The lights and the backdrop circle the model. */
    val lightSpin: Boolean = false,
) {
    fun json(): String = buildJsonObject {
        put("surface", surface.wire)
        put("lighting", lighting.wire)
        put("backdrop", backdrop.wire)
        put("turntable", turntable)
        put("lightSpin", lightSpin)
    }.toString()
}

/** What the model holds, as the viewer states it beside it (desktop's `ModelStats`). */
@Immutable
data class ModelStats(val kind: Kind, val count: Int) {
    enum class Kind(@PluralsRes val words: Int) {
        Mesh(R.plurals.model_stats_triangles),
        Points(R.plurals.model_stats_points),
        Lines(R.plurals.model_stats_segments),
    }

    companion object {
        /** The page's `stats`: `{kind: "mesh", triangles}`, `{kind: "points", points}` or `{kind: "lines", segments}`. */
        fun parse(stats: JsonObject?): ModelStats? {
            stats ?: return null
            fun count(key: String) = (stats[key] as? JsonPrimitive)?.intOrNull ?: 0
            return when ((stats["kind"] as? JsonPrimitive)?.content) {
                "mesh" -> ModelStats(Kind.Mesh, count("triangles"))
                "points" -> ModelStats(Kind.Points, count("points"))
                "lines" -> ModelStats(Kind.Lines, count("segments"))
                else -> null
            }
        }
    }
}

/** Where the page is: still opening the model, drawing it, or why it could not. */
sealed interface ModelState {
    data object Opening : ModelState
    data class Ready(val stats: ModelStats?) : ModelState
    data class Failed(val message: String?) : ModelState
}

object ModelViewerSpec {
    /** desktop's tool bar is 40; on a phone each control is a 48 touch target. */
    val bar = 48.dp
    val barPadding = 8.dp
    val gap = 4.dp
    val control = 48.dp
    val glyph = 20.dp
    val picker = happyTextStyle(fontSize = 14, lineHeight = 20)
    val stats = happyTextStyle(fontSize = 12, lineHeight = 16)
    /** Under this the stats leave the bar for the frame's corner (desktop hides them under 480). */
    val statsInBar = 480.dp
    val statsInset = 12.dp
    val statsPadH = 8.dp
    val statsPadV = 4.dp
    val statsRadius = 12.dp
    const val STATS_GROUND = 0.85f
    val notice = happyTextStyle(fontSize = 15, lineHeight = 20)
    val noticeDetail = happyTextStyle(fontSize = 13, lineHeight = 18)
    const val PAGE = "https://appassets.androidplatform.net/assets/modelviewer/index.html"
    const val MODEL = "https://appassets.androidplatform.net/model/"
}

object ModelViewerTags {
    const val VIEWER = "modelViewer"
    const val FRAME = "modelViewer.frame"
    const val TOOLS = "modelViewer.tools"
    const val SURFACE = "modelViewer.surface"
    const val LIGHTING = "modelViewer.lighting"
    const val BACKDROP = "modelViewer.backdrop"
    const val TURN = "modelViewer.turn"
    const val LIGHTS = "modelViewer.lights"
    const val RESET = "modelViewer.reset"
    const val STATS = "modelViewer.stats"
    const val NOTICE = "modelViewer.notice"
}

/** Whether the model draws in a WebView; false in Robolectric and without a WebView provider, where the notice stands alone. */
val LocalModelWebView = staticCompositionLocalOf { modelWebViewAvailable() }

private fun modelWebViewAvailable(): Boolean =
    Build.FINGERPRINT != "robolectric" && runCatching { WebView.getCurrentWebViewPackage() != null }.getOrDefault(false)

/**
 * desktop ModelViewer (C-404): one 3D model, turned in the hand. The frame
 * (grouped background) is the page desktop draws it in, three.js and
 * desktop's own `modelScene.ts` bundled in the app
 * (`app/src/main/modelviewer`, nothing fetched from the network), in a
 * WebView over the app's own asset origin, the model's bytes served to it
 * from memory; one finger turns it, two move it and bring it closer.
 * Opening, it says so in the middle ("Opening name…"); failing, why.
 *
 * Under it, once drawn, the tool bar: [ModelViewerSpec.bar] high on the
 * surface with a divider above, centred, 4 apart: the Surface, Lighting
 * and Background pickers (each the current choice and a chevron, opening
 * its list with a check on the current one), the turntable and the
 * circling lights (toggles, tinted when on), the stats ("12,345
 * triangles") where the bar is at least 480 wide, else on a surface pill
 * at the frame's top start 12 in, and Reset view; where they don't fit the bar scrolls
 * sideways. Drawing stops with the view.
 */
@Composable
fun ModelViewer(bytes: ByteArray, name: String, format: String, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    var state by remember(bytes) { mutableStateOf<ModelState>(ModelState.Opening) }
    var look by rememberSaveable(stateSaver = ModelLookSaver) { mutableStateOf(ModelLook()) }
    val page = remember(bytes) { ModelPage() }
    val available = LocalModelWebView.current
    val failed = stringResource(R.string.model_viewer_unreadable)
    BoxWithConstraints(modifier.fillMaxSize().background(colors.surface).testTag(ModelViewerTags.VIEWER)) {
        val wide = maxWidth >= ModelViewerSpec.statsInBar
        Column(Modifier.fillMaxSize()) {
            Box(
                Modifier.weight(1f).fillMaxWidth().background(colors.grouped.background).testTag(ModelViewerTags.FRAME)
                    .semantics { contentDescription = name },
                contentAlignment = Alignment.Center,
            ) {
                if (available) {
                    val currentLook by rememberUpdatedState(look)
                    val ground = colors.grouped.background
                    val dark = colors.dark
                    AndroidView(
                        factory = { context ->
                            modelWebView(context, ground, dark, bytes) { message ->
                                when ((message["type"] as? JsonPrimitive)?.content) {
                                    "loaded" -> page.open(format, currentLook)
                                    "ready" -> state = ModelState.Ready(ModelStats.parse(message["stats"] as? JsonObject))
                                    "error" -> state = ModelState.Failed((message["message"] as? JsonPrimitive)?.content)
                                }
                            }.also { page.view = it }
                        },
                        onRelease = { view ->
                            page.view = null
                            view.destroy()
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                ModelNotice(if (available) state else ModelState.Failed(failed), name)
                val ready = state as? ModelState.Ready
                if (ready?.stats != null && !wide) {
                    // On a pill of the surface, so it reads over a dark backdrop as well as the bare frame.
                    StatsText(
                        ready.stats,
                        Modifier.align(Alignment.TopStart).padding(ModelViewerSpec.statsInset)
                            .background(colors.surface.copy(alpha = ModelViewerSpec.STATS_GROUND), RoundedCornerShape(ModelViewerSpec.statsRadius))
                            .padding(horizontal = ModelViewerSpec.statsPadH, vertical = ModelViewerSpec.statsPadV),
                    )
                }
            }
            val ready = state as? ModelState.Ready
            if (ready != null) {
                ModelTools(
                    look = look,
                    stats = ready.stats.takeIf { wide },
                    onLook = { changed ->
                        look = changed
                        page.look(changed)
                    },
                    onReset = page::reset,
                )
            }
        }
    }
}

/** The page's model and its look, once loaded: the app's side of `page.ts`. */
private class ModelPage {
    var view: WebView? = null

    fun open(format: String, look: ModelLook) {
        val format = JsonPrimitive(format).toString()
        view?.evaluateJavascript("happyModel.open(${JsonPrimitive(ModelViewerSpec.MODEL + "model").toString()}, $format, ${look.json()})", null)
    }

    fun look(look: ModelLook) {
        view?.evaluateJavascript("happyModel.look(${look.json()})", null)
    }

    fun reset() {
        view?.evaluateJavascript("happyModel.reset()", null)
    }
}

private val ModelLookSaver = androidx.compose.runtime.saveable.Saver<ModelLook, String>(
    save = { "${it.surface.name},${it.lighting.name},${it.backdrop.name},${it.turntable},${it.lightSpin}" },
    restore = { saved ->
        val parts = saved.split(',')
        runCatching {
            ModelLook(ModelSurface.valueOf(parts[0]), ModelLighting.valueOf(parts[1]), ModelBackdrop.valueOf(parts[2]), parts[3].toBoolean(), parts[4].toBoolean())
        }.getOrNull()
    },
)

/**
 * The page in a WebView on the app's asset origin: the bundle from the
 * APK's assets, and [bytes] as the one model it may read. It navigates
 * nowhere else; the page's messages come back on the main thread.
 */
@SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
private fun modelWebView(context: Context, ground: androidx.compose.ui.graphics.Color, dark: Boolean, bytes: ByteArray, onMessage: (JsonObject) -> Unit): WebView {
    val assets = WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .addPathHandler("/model/") { WebResourceResponse("application/octet-stream", null, ByteArrayInputStream(bytes)) }
        .build()
    val main = Handler(Looper.getMainLooper())
    return themedWebView(context, ground, dark).apply {
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportZoom(false)
        addJavascriptInterface(
            object {
                @JavascriptInterface
                fun postMessage(data: String) {
                    val message = runCatching { Json.parseToJsonElement(data) as? JsonObject }.getOrNull() ?: return
                    main.post { onMessage(message) }
                }
            },
            "HappyModelHost",
        )
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url) ?: WebResourceResponse("text/plain", null, 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

            // A model is a document: it opens nothing.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
        }
        loadUrl(ModelViewerSpec.PAGE)
    }
}

/** Every state with no model on screen says why, centred over the frame (desktop's `ModelViewerNotice`). */
@Composable
private fun ModelNotice(state: ModelState, name: String) {
    if (state is ModelState.Ready) return
    val colors = HappyTheme.colors
    Column(
        Modifier.padding(24.dp).testTag(ModelViewerTags.NOTICE),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when (state) {
            ModelState.Opening -> {
                com.slopus.happy.ui.components.PageProgressIndicator(Modifier.size(16.dp), color = colors.textSecondary, strokeWidth = 2.dp)
                Text(stringResource(R.string.model_viewer_opening, name), style = ModelViewerSpec.notice, color = colors.textSecondary, textAlign = TextAlign.Center)
            }
            is ModelState.Failed -> {
                Icon(Ionicon.Close, ModelViewerSpec.glyph, colors.textDestructive)
                Text(stringResource(R.string.model_viewer_failed, name), style = ModelViewerSpec.notice, color = colors.text, textAlign = TextAlign.Center)
                Text(state.message ?: stringResource(R.string.model_viewer_unreadable), style = ModelViewerSpec.noticeDetail, color = colors.textSecondary, textAlign = TextAlign.Center)
            }
            is ModelState.Ready -> Unit
        }
    }
}

@Composable
private fun StatsText(stats: ModelStats, modifier: Modifier = Modifier) {
    val count = remember(stats.count) { NumberFormat.getIntegerInstance().format(stats.count) }
    Text(
        pluralStringResource(stats.kind.words, stats.count, count),
        style = ModelViewerSpec.stats,
        color = HappyTheme.colors.textSecondary,
        maxLines = 1,
        modifier = modifier.testTag(ModelViewerTags.STATS),
    )
}

/** The tool bar under the frame ([ModelViewer]'s spec). */
@Composable
internal fun ModelTools(look: ModelLook, stats: ModelStats?, onLook: (ModelLook) -> Unit, onReset: () -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth().background(colors.surface).testTag(ModelViewerTags.TOOLS)) {
        Box(Modifier.fillMaxWidth().height(com.slopus.happy.ui.components.hairline()).background(colors.divider))
        // Centred where it fits; on a narrow phone, or in a longer language, it scrolls rather than cuts a control off.
        BoxWithConstraints(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .horizontalScroll(rememberScrollState())
                .widthIn(min = maxWidth)
                .heightIn(min = ModelViewerSpec.bar)
                .padding(horizontal = ModelViewerSpec.barPadding),
            horizontalArrangement = Arrangement.spacedBy(ModelViewerSpec.gap, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Picker(R.string.model_viewer_surface, ModelSurface.entries, look.surface, { it.label }, ModelViewerTags.SURFACE) { onLook(look.copy(surface = it)) }
            Picker(R.string.model_viewer_lighting, ModelLighting.entries, look.lighting, { it.label }, ModelViewerTags.LIGHTING) { onLook(look.copy(lighting = it)) }
            Picker(R.string.model_viewer_background, ModelBackdrop.entries, look.backdrop, { it.label }, ModelViewerTags.BACKDROP) { onLook(look.copy(backdrop = it)) }
            Toggle(Ionicon.SyncOutline, stringResource(R.string.model_viewer_turn), look.turntable, ModelViewerTags.TURN) { onLook(look.copy(turntable = !look.turntable)) }
            Toggle(Ionicon.SunnyOutline, stringResource(R.string.model_viewer_lights), look.lightSpin, ModelViewerTags.LIGHTS) { onLook(look.copy(lightSpin = !look.lightSpin)) }
            if (stats != null) StatsText(stats, Modifier.padding(horizontal = 4.dp))
            Toggle(Ionicon.LocateOutline, stringResource(R.string.model_viewer_reset), null, ModelViewerTags.RESET, onReset)
        }
        }
    }
}

/** One of the bar's pickers: the current choice and a chevron, opening its list. */
@Composable
private fun <T> Picker(@StringRes label: Int, options: List<T>, value: T, words: (T) -> Int, tag: String, onPick: (T) -> Unit) {
    val colors = HappyTheme.colors
    var open by remember { mutableStateOf(false) }
    val title = stringResource(label)
    val current = stringResource(words(value))
    Box {
        Row(
            Modifier
                .heightIn(min = ModelViewerSpec.control)
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.DropdownList, onClickLabel = title) { open = true }
                .padding(horizontal = 8.dp)
                .semantics { contentDescription = "$title, $current" }
                .testTag(tag),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(current, style = ModelViewerSpec.picker, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.width(2.dp))
            Icon(Ionicon.ChevronDown, 14.dp, colors.textSecondary)
        }
        HappyDropdownMenu(open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                HappyMenuItem(stringResource(words(option)), onClick = { open = false; onPick(option) }, selected = option == value)
            }
        }
    }
}

/** A glyph button in the bar; [on] tints it while it is on, null for one that only acts. */
@Composable
private fun Toggle(icon: Ionicon, label: String, on: Boolean?, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        Modifier
            .size(ModelViewerSpec.control)
            .clip(RoundedCornerShape(8.dp))
            .then(if (on == true) Modifier.background(colors.text.copy(alpha = 0.08f)) else Modifier)
            .clickable(role = if (on == null) Role.Button else Role.Switch, onClickLabel = label, onClick = onClick)
            .semantics {
                contentDescription = label
                if (on != null) selected = on
            }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, ModelViewerSpec.glyph, if (on == true) colors.textLink else colors.text)
    }
}
