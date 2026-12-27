package com.slopus.happy.ui.conversation

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.res.Configuration
import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.animation.PathInterpolator
import androidx.annotation.RequiresApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.slopus.happy.ui.components.GlassTravel
import com.slopus.happy.R
import kotlinx.coroutines.flow.collectLatest
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The keyboard as Telegram's AdjustPanLayoutHelper moves a chat for it
 * (`ui/ActionBar/AdjustPanLayoutHelper.java`): the layout takes the
 * keyboard's height once, at whichever end of its animation that is lower
 * ([rest]: as a hide starts, as a show ends), and on every frame between,
 * what rides it is only drawn higher ([lift], a translation), with no
 * composition, measure, placement or positioned callback.
 *
 * The frames come from [KeyboardMotion]: on Android 11+ the IME's own
 * animation (`WindowInsetsAnimation.Callback`, AdjustPanLayoutHelper's
 * inset-animator path), which it also keeps from the Compose tree, so
 * Compose's own insets don't animate a layout under it; before Android 11,
 * Telegram's 250 ms on cubic-bezier(0.199, 0.011, 0.279, 0.910), from
 * where the keyboard was to where the window says it is, as
 * AdjustPanLayoutHelper's pre-draw path animates. Read [rest] only where
 * things are measured or placed, [lift] and [travel] only where they draw.
 */
@Stable
class KeyboardLift internal constructor(private val motion: KeyboardMotion) {
    // The emoji panel standing in the keyboard's place, as a keyboard of its own under the window's:
    // where its rise or fall started, where it ends, and where it is ([ComposerPanel]).
    private var panelFrom by mutableIntStateOf(0)
    private var panelTo by mutableIntStateOf(0)
    private var panelNow by mutableIntStateOf(0)

    /** The keyboard's height over the navigation bar that the layout is given, in pixels. Read where it lays out or places, not where it composes. */
    val rest: Int get() = maxOf(motion.rest, min(panelFrom, panelTo))

    /** How far above [rest] the keyboard is this frame, in pixels. Read only where things draw. */
    val lift: Int get() = (now - rest).coerceAtLeast(0)

    /**
     * The tallest the keyboard has come to rest at in this orientation since
     * the app started, in pixels over the navigation bar: what [reservingKeyboard]
     * keeps clear whether the keyboard is up or not. Read where it lays out.
     */
    val reserve: Int get() = motion.reserve

    /** The keyboard's height over the navigation bar this frame, in pixels. Read only where things draw. */
    val now: Int get() = maxOf(motion.now, panelNow)

    /** The window's own keyboard this frame, whatever panel stands there. */
    internal val typing: Int get() = motion.now

    /** The window's own keyboard where it will be, up or down, once it has stopped. */
    internal val typingTo: Int get() = motion.to

    /** It is up and covers nothing of the window: a floating one. */
    internal val floating: Boolean get() = motion.floating

    /** The window's shape now, which [com.slopus.happy.stickers.KeyboardHeights] are kept by. */
    internal val shape: com.slopus.happy.stickers.KeyboardHeights.Shape? get() = motion.shape()

    /** The hinge is half open. */
    internal val bent: Boolean get() = motion.bent

    /** It is as tall as it will be, where it is up and still: the panel about to take its place needn't wait to know ([KeyboardMotion.RESTS_MS]). */
    internal fun learnHeight() {
        if (typingRests) motion.learn()
    }

    /** With a hardware keyboard attached, the last time this one was asked for it never came. */
    internal var absent: Boolean
        get() = motion.absent
        set(value) { motion.absent = value }

    /** It is up and still. */
    internal val typingRests: Boolean get() = motion.to > 0 && motion.now == motion.to && motion.rest == motion.to

    /** The panel's height this frame, in pixels over the navigation bar. */
    internal val panel: Int get() = panelNow

    /** The tallest the panel is on its way between two heights: what it is laid out at, and drawn that much lower. */
    internal val panelSpan: Int get() = maxOf(panelFrom, panelTo)

    /** The panel is [height] high at once: it takes over from a keyboard that high, or gives way to one. */
    internal fun setPanel(height: Int) {
        slideTo = null
        panelFrom = height
        panelTo = height
        panelNow = height
    }

    /** The panel goes to [height] on the keyboard's own motion. */
    internal suspend fun movePanel(height: Int) {
        if (height == panelTo && panelNow == panelTo) return
        slideTo = null
        glide(height, KeyboardSpec.interpolator)
    }

    private suspend fun glide(height: Int, curve: PathInterpolator) {
        panelFrom = panelNow
        panelTo = height
        val start = panelNow
        androidx.compose.animation.core.animate(
            0f, 1f,
            animationSpec = androidx.compose.animation.core.tween(KeyboardSpec.DURATION_MS.toInt(), easing = { curve.getInterpolation(it) }),
        ) { share, _ -> panelNow = (start + (height - start) * share).roundToInt() }
        setPanel(height)
    }

    private enum class Lead { Panel, Keyboard }

    /** The window's keyboard leaves for the panel, or comes in its place, until [settled]. */
    private var lead: Lead? = null
    private var goal = 0
    /** How far that motion was as it was first seen moving; the rest of it is the panel's whole way. NaN before. */
    private var since = Float.NaN
    /** The tallest the keyboard was, or was going to be, since [toPanel]. */
    private var tallest = 0

    /** The panel's own way where the keyboard's says nothing of it ([moved]), and where that ends. */
    private var slideTo by mutableStateOf<Int?>(null)

    /** The panel is on its own way still. */
    internal val sliding: Boolean get() = slideTo != null

    /**
     * The panel takes the keyboard's place [height] high. Everything stays
     * where it is until the keyboard's motion begins, then goes from here to
     * there along it: not at all where the two are as tall, and in one move,
     * ending as the keyboard does, where they aren't.
     */
    internal fun toPanel(height: Int) = follow(Lead.Panel, height)

    /** The keyboard takes the panel's place, in the same way. */
    internal fun toKeyboard() = follow(Lead.Keyboard, 0)

    private fun follow(by: Lead, height: Int) {
        setPanel(now)
        lead = by
        goal = height
        since = Float.NaN
        tallest = maxOf(motion.now, motion.to)
        motion.follow(this)
    }

    /** That swap is over, or another begins: what is here stays here. */
    internal fun settled() {
        slideTo = null
        lead = null
        motion.unfollow(this)
    }

    /**
     * To [end] on a motion of its own, as long as the system's: from the
     * next frame on, by [slides].
     */
    private fun slide(end: Int) {
        if (slideTo == end || panelNow == end && panelTo == end) return
        panelFrom = panelNow
        panelTo = end
        slideTo = end
    }

    /** Moves the panel where [moved] has it take its own way, for as long as it is collected. */
    internal suspend fun slides() = snapshotFlow { slideTo }.collectLatest { end ->
        if (end != null) glide(end, KeyboardSpec.system)
    }

    /**
     * The window's keyboard moved, or is about to; before the frame that shows it.
     *
     * The panel shares its motion. Two have none to share, and the panel
     * takes a like one of its own: a keyboard that is gone or there at once,
     * and one that hardly reaches into the window. That is a split's lower
     * half: the system slides the whole window up for the keyboard, and tells
     * it only of the few pixels it still covers.
     */
    internal fun moved() {
        val lead = lead ?: return
        tallest = maxOf(tallest, motion.now, motion.to)
        // On its way the other way still, or about to turn: held until it comes round.
        val ours = motion.heading && if (lead == Lead.Panel) motion.to == 0 else motion.to > 0
        if (!ours) {
            setPanel(panelNow)
            since = Float.NaN
            return
        }
        val end = if (lead == Lead.Panel) goal else motion.to
        val share = motion.share
        if (motion.slight(if (lead == Lead.Panel) tallest else motion.to) || sliding || (since.isNaN() && share >= 1f)) return slide(end)
        if (panelTo != end) {
            panelFrom = panelNow
            panelTo = end
            since = Float.NaN
        }
        if (share >= 1f) return setPanel(end)
        if (share <= 0f) return
        if (since.isNaN()) {
            since = share
            panelFrom = panelNow
        }
        panelNow = (panelFrom + (end - panelFrom) * ((share - since) / (1f - since)).coerceIn(0f, 1f)).roundToInt()
    }

    /**
     * What is placed [aboveKeyboard] travels with it: up by the keyboard's
     * height over the navigation bar this frame, between where its animation
     * started and where it ends. The glass over the transcript blurs the band
     * the whole way passes under it once ([GlassTravel]). Read where it draws.
     */
    val travel: GlassTravel = object : GlassTravel {
        override val now: Int get() = this@KeyboardLift.now
        override val from: Int get() = maxOf(motion.from, panelFrom)
        override val to: Int get() = maxOf(motion.to, panelTo)
        override val lift: Int get() = this@KeyboardLift.lift
    }
}

/**
 * The window's keyboard for the [KeyboardLift]s on it (one per Compose
 * window, shared): held by the screens that ride it while they are started.
 *
 * Held, it sits on the Compose view's parent: an insets listener reads the
 * keyboard's height from what is applied to the window, and on Android 11+
 * a `WindowInsetsAnimation.Callback` with `DISPATCH_MODE_STOP` follows the
 * IME's animation frame by frame, as AdjustPanLayoutHelper's does, and
 * keeps the animation from the Compose view below it. Compose's
 * `WindowInsets` then take the keyboard's end state as it starts and hold
 * it, instead of being dispatched every frame (the `insets_animation` and
 * the measure each frame cost before; research/telegram-chat.md). Nothing in
 * a screen that rides the keyboard reads them.
 */
internal class KeyboardMotion private constructor(private val host: View?) : GlassTravel {
    private var restState by mutableIntStateOf(0)
    private var nowState by mutableIntStateOf(0)
    private var fromState by mutableIntStateOf(0)
    private var toState by mutableIntStateOf(0)
    private var reserveState by mutableIntStateOf(0)

    val rest: Int get() = restState
    val reserve: Int get() = reserveState
    override val now: Int get() = nowState
    override val from: Int get() = fromState
    override val to: Int get() = toState
    override val lift: Int get() = (nowState - restState).coerceAtLeast(0)

    /** The keyboard's height in what was last applied to the window: where it is going, or is. */
    private var applied = 0
    private var animating = false
    private val followers = ArrayList<KeyboardLift>(1)
    private val heights = host?.let { com.slopus.happy.stickers.KeyboardHeights.get(it.context) }

    /** Up, and over none of the window. */
    var floating by androidx.compose.runtime.mutableStateOf(false)
        private set

    /** Asked for, it didn't come; until one does. */
    var absent = false

    /** The hinge is half open ([rememberKeyboardLift] watches it). */
    var bent by androidx.compose.runtime.mutableStateOf(false)

    /** Where it goes is known: not between being told it will move and where to. */
    val heading: Boolean get() = !animating || toState != fromState

    /** How far it is on its way there, 1 at rest. */
    val share: Float get() = if (!animating || toState == fromState) 1f else (nowState - fromState).toFloat() / (toState - fromState)

    /** [height] is less of the window than any keyboard over it takes. */
    fun slight(height: Int): Boolean = height < com.slopus.happy.stickers.KeyboardHeights.LEAST * (host?.resources?.displayMetrics?.density ?: 1f)

    fun follow(lift: KeyboardLift) {
        if (lift !in followers) followers += lift
    }

    fun unfollow(lift: KeyboardLift) {
        followers -= lift
    }

    fun shape(): com.slopus.happy.stickers.KeyboardHeights.Shape? =
        host?.resources?.configuration?.let { com.slopus.happy.stickers.KeyboardHeights.Shape(it.screenWidthDp, it.screenHeightDp, bent) }

    private var fallback: ValueAnimator? = null
    private var users = 0

    init {
        heights?.load()
        // Made in composition: written, not sent.
        settle(host?.let(::current) ?: 0, send = false)
    }

    fun acquire() {
        if (users++ == 0) install()
    }

    fun release() {
        if (--users == 0) uninstall()
    }

    private fun install() {
        val host = host ?: return
        applied = current(host)
        settle(applied)
        host.setOnApplyWindowInsetsListener { view, insets ->
            // A turn of the phone comes with new insets: the other orientation's keyboard is reserved.
            reserveState = tallest[orientation()]
            val seen = WindowInsetsCompat.toWindowInsetsCompat(insets, view)
            val height = above(seen)
            applied(height)
            floating = height == 0 && seen.isVisible(WindowInsetsCompat.Type.ime())
            if (height > 0 || floating) absent = false
            view.onApplyWindowInsets(insets)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) host.setWindowInsetsAnimationCallback(Follow())
    }

    private fun uninstall() {
        val host = host ?: return
        host.setOnApplyWindowInsetsListener(null)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) host.setWindowInsetsAnimationCallback(null)
        settle(applied)
        // Nothing tells of its going from here on.
        host.removeCallbacks(learning)
    }

    /**
     * The window's insets have the keyboard [height] high. Mid-animation that
     * is where it ends: the layout takes the lower of its two ends. Otherwise
     * it is there now, or, before Android 11, Telegram's animation takes it
     * there.
     */
    private fun applied(height: Int) {
        applied = height
        when {
            animating && fallback == null -> {
                toState = height
                restState = min(fromState, height)
                send()
            }
            height == toState && (animating || height == nowState) -> Unit
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> settle(height)
            else -> animate(height)
        }
    }

    private fun begin() {
        host?.removeCallbacks(learning)
        fallback?.cancel()
        fallback = null
        animating = true
        fromState = nowState
        toState = nowState
    }

    /** AdjustPanLayoutHelper's pre-draw path: 250 ms on its curve from where the keyboard is to [height]. */
    private fun animate(height: Int) {
        begin()
        toState = height
        restState = min(fromState, height)
        val start = fromState
        val animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = KeyboardSpec.DURATION_MS
            interpolator = KeyboardSpec.interpolator
            addUpdateListener { move((start + (height - start) * it.animatedFraction).roundToInt()) }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }
                override fun onAnimationEnd(animation: Animator) {
                    if (cancelled || fallback !== animation) return
                    settle(applied)
                }
            })
        }
        fallback = animator
        send()
        animator.start()
    }

    private fun move(height: Int) {
        if (height == nowState) return
        nowState = height
        send()
    }

    private fun settle(height: Int, send: Boolean = true) {
        fallback = null
        animating = false
        val orientation = orientation()
        tallest[orientation] = maxOf(tallest[orientation], height)
        reserveState = tallest[orientation]
        restState = height
        nowState = height
        fromState = height
        toState = height
        if (send) {
            host?.removeCallbacks(learning)
            restingOn = shape()
            if (height > 0) host?.postDelayed(learning, RESTS_MS)
            send()
        }
    }

    /** The shape of window it came to rest on. */
    private var restingOn: com.slopus.happy.stickers.KeyboardHeights.Shape? = null
    private val learning = Runnable { learn() }

    /** The panel in its place is as tall as it is now, on this shape of window. */
    fun learn() {
        val host = host ?: return
        host.removeCallbacks(learning)
        val shape = shape() ?: return
        if (animating || nowState <= 0 || shape != restingOn) return
        heights?.learn(shape, nowState / host.resources.displayMetrics.density)
    }

    private fun orientation(): Int = if (host?.resources?.configuration?.orientation == Configuration.ORIENTATION_LANDSCAPE) 1 else 0

    /** Observers learn of the writes now, so this frame's layout and draw see them, as Compose's own insets do. */
    private fun send() {
        for (lift in followers) lift.moved()
        Snapshot.sendApplyNotifications()
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private inner class Follow : WindowInsetsAnimation.Callback(DISPATCH_MODE_STOP) {
        override fun onPrepare(animation: WindowInsetsAnimation) {
            if (animation.ime) begin()
        }

        override fun onProgress(insets: WindowInsets, running: MutableList<WindowInsetsAnimation>): WindowInsets {
            if (animating && running.any { it.ime }) move(above(WindowInsetsCompat.toWindowInsetsCompat(insets, host)))
            return insets
        }

        override fun onEnd(animation: WindowInsetsAnimation) {
            if (animation.ime && animating) settle(applied)
        }
    }

    companion object {
        /**
         * How long it stands still to have come to rest: one that closes in jumps, with no motion told
         * (a key pressed on a hardware keyboard), stands at each for a moment.
         */
        const val RESTS_MS = 500L

        /** The tallest resting keyboard seen, upright and on its side, for the whole process: a new window starts with it. */
        private val tallest = IntArray(2)

        /**
         * The motion of [view]'s window, kept on its parent (the Compose view's own insets callbacks
         * are Compose's) as a tag, so it goes with the window.
         */
        fun of(view: View): KeyboardMotion {
            val host = view.parent as? View ?: return KeyboardMotion(null)
            return host.getTag(R.id.keyboard_motion) as? KeyboardMotion ?: KeyboardMotion(host).also { host.setTag(R.id.keyboard_motion, it) }
        }

        private val WindowInsetsAnimation.ime: Boolean
            @RequiresApi(Build.VERSION_CODES.R) get() = typeMask and WindowInsets.Type.ime() != 0

        private fun current(view: View): Int = ViewCompat.getRootWindowInsets(view)?.let(::above) ?: 0

        /** The keyboard's height over the navigation bar. */
        private fun above(insets: WindowInsetsCompat): Int =
            (insets.getInsets(WindowInsetsCompat.Type.ime()).bottom - insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom).coerceAtLeast(0)
    }
}

/** Told of each [KeyboardLift] made, for a debug screen that measures the composer's frames; off unless one sets [seen]. */
internal object KeyboardProbe {
    @Volatile var seen: ((KeyboardLift) -> Unit)? = null
}

/** Telegram's keyboard motion (AdjustPanLayoutHelper's `keyboardDuration` and `keyboardInterpolator`, ChatListItemAnimator's). */
object KeyboardSpec {
    const val DURATION_MS = 250L
    val interpolator = PathInterpolator(0.199f, 0.011f, 0.279f, 0.910f)
    /** The system's own, on which it slides a split's window out of the keyboard's way (DisplayImeController's). */
    val system = PathInterpolator(0.4f, 0f, 0.2f, 1f)
}

/** The window's [KeyboardLift], held while this screen is started. */
@Composable
fun rememberKeyboardLift(): KeyboardLift {
    val view = LocalView.current
    val motion = remember(view) { KeyboardMotion.of(view) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(motion, lifecycle) {
        var held = false
        fun hold(now: Boolean) {
            if (now == held) return
            held = now
            if (now) motion.acquire() else motion.release()
        }
        // Started, not composed: a screen kept under another doesn't hold the window's keyboard from it.
        val observer = LifecycleEventObserver { _, _ -> hold(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            hold(false)
        }
    }
    val context = androidx.compose.ui.platform.LocalContext.current
    androidx.compose.runtime.LaunchedEffect(motion, context) {
        // The same window, half folded, has a keyboard of its own height.
        try {
            androidx.window.layout.WindowInfoTracker.getOrCreate(context).windowLayoutInfo(context).collect { info ->
                motion.bent = info.displayFeatures.any { it is androidx.window.layout.FoldingFeature && it.state == androidx.window.layout.FoldingFeature.State.HALF_OPENED }
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            // No window to ask (a preview, a test): flat.
        }
    }
    return remember(motion) { KeyboardLift(motion).also { KeyboardProbe.seen?.invoke(it) } }
}

/**
 * Drawn [KeyboardLift.lift] higher ([share] of it: half for what sits
 * centred between the bar and the dock), as AdjustPanLayoutHelper's
 * `onPanTranslationUpdate` sets a View's translation: a frame of the
 * keyboard draws this node again (a translation and its layer), and
 * nothing is composed, measured or placed for it. Its own layer inside, so
 * the content isn't recorded again, and one outside, so the parent isn't.
 */
fun Modifier.riding(keyboard: KeyboardLift, share: Float = 1f): Modifier =
    graphicsLayer()
        .drawWithContent { translate(0f, -(keyboard.lift * share).toInt().toFloat()) { this@drawWithContent.drawContent() } }
        .graphicsLayer()

/**
 * Placed above the keyboard: [KeyboardLift.rest] higher, read where it is
 * placed, so the keyboard settling moves it and lays nothing out, and drawn
 * [KeyboardLift.lift] higher on top ([riding]), for what doesn't need the
 * room above the keyboard to measure (the dock's fade, the jump button).
 */
fun Modifier.aboveKeyboard(keyboard: KeyboardLift): Modifier =
    offset { IntOffset(0, -keyboard.rest) }.riding(keyboard)

/**
 * Where the keyboard at its tallest ([KeyboardLift.reserve]) would leave
 * this, up or not: in a column laid out above the keyboard
 * ([keyboardPadding]) and drawn with it ([riding]), the room this fills
 * ends that far over the keyboard's foot at every frame, so what is centred
 * in it never moves as the keyboard comes and goes. Only a keyboard taller
 * than any before moves it, on by half what it adds, frame by frame, as
 * [riding] at half moves what is centred; it then holds there.
 */
fun Modifier.reservingKeyboard(keyboard: KeyboardLift): Modifier =
    layout { measurable, constraints ->
        // The column ends [rest] over the keyboard's foot; the room ends at the reserve.
        val room = (keyboard.reserve - keyboard.rest).coerceAtLeast(0)
        val placeable = measurable.measure(constraints.offset(vertical = -room))
        layout(placeable.width, constraints.constrainHeight(placeable.height + room)) { placeable.place(0, 0) }
    }
        .graphicsLayer()
        .drawWithContent {
            // The column is drawn [lift] higher; undone, less half of what the keyboard goes past the reserve.
            val reserve = keyboard.reserve
            val past = (maxOf(reserve, keyboard.now) - maxOf(reserve, keyboard.rest)) / 2
            translate(0f, (keyboard.lift - past).toFloat()) { this@drawWithContent.drawContent() }
        }
        .graphicsLayer()

/**
 * [bottom] and the keyboard's [KeyboardLift.rest] of room kept under this,
 * read where it is laid out: the keyboard settling measures it again and
 * composes nothing.
 */
fun Modifier.keyboardPadding(keyboard: KeyboardLift, bottom: Dp = 0.dp): Modifier = layout { measurable, constraints ->
    val room = bottom.roundToPx() + keyboard.rest
    val placeable = measurable.measure(constraints.offset(vertical = -room))
    layout(placeable.width, constraints.constrainHeight(placeable.height + room)) { placeable.place(0, 0) }
}

/**
 * The padding of a list placed [aboveKeyboard] at its whole height: the
 * keyboard's [KeyboardLift.rest] goes over its top, which is then that far
 * above the screen, so its oldest end still rests under the bar. The list
 * keeps its height and its rows where the keyboard comes and goes: none
 * is composed or placed again as it settles, and those it uncovers are
 * already there. Read as the list lays out.
 */
@Stable
class KeyboardPadding(private val top: Dp, private val bottom: Dp, private val keyboard: KeyboardLift, private val density: Density) : PaddingValues {
    override fun calculateTopPadding(): Dp = top + with(density) { keyboard.rest.toDp() }
    override fun calculateBottomPadding(): Dp = bottom
    override fun calculateLeftPadding(layoutDirection: LayoutDirection): Dp = 0.dp
    override fun calculateRightPadding(layoutDirection: LayoutDirection): Dp = 0.dp
}
