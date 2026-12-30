package com.slopus.happy.ui.widgets

import android.content.Context
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout

/**
 * Where a widget's running page may be: the [PageSlot] of the card that draws
 * it, or the window's [PageParking]. A page goes from one to the other with
 * [moveTo], in one window without ever leaving it: a WebView taken out of its
 * window lets go of what it has drawn, and comes back blank.
 */
internal abstract class PageHolder(context: Context) : ViewGroup(context) {
    /** The size a page is given here; null for the one it has. */
    protected abstract fun size(): Pair<Int, Int>?

    /** Lays [page] out now rather than at the next pass, so the frame that shows it has it in place. */
    private fun fit(page: View) {
        val (w, h) = size() ?: (page.width to page.height)
        page.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
        page.layout(0, 0, w, h)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        for (i in 0 until childCount) fit(getChildAt(i))
    }

    private fun give(page: View) {
        if (page.hasFocus()) page.clearFocus()
        // A finger still down on it is on the list from now on.
        val now = SystemClock.uptimeMillis()
        MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0).let { dispatchTouchEvent(it); it.recycle() }
        detachViewFromParent(page)
        invalidate()
    }

    private fun take(page: View) {
        attachViewToParent(page, childCount, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        placed(page)
    }

    private fun placed(page: View) {
        if (isLaidOut || size() == null) fit(page)
        requestLayout()
        invalidate()
    }

    companion object {
        /** Puts this page in [to], or in no window at all. */
        fun View.moveTo(to: PageHolder?) {
            val from = parent as PageHolder?
            if (from === to) return
            if (from != null && to != null && from.isAttachedToWindow && to.isAttachedToWindow && from.rootView === to.rootView) {
                from.give(this)
                to.take(this)
            } else {
                from?.removeView(this)
                to?.addView(this)
                to?.placed(this)
            }
        }
    }
}

/**
 * The box a card draws a page in. It says when it has come ([onEnter]) and,
 * before what is in it is told of leaving the window, that it goes
 * ([onLeave]), so the page can be moved out in time. A ViewGroup tells its
 * children of both in their order, hence the two empty views around [holder].
 */
internal class PageSlot(context: Context, private val onEnter: (PageSlot) -> Unit, private val onLeave: (PageSlot) -> Unit) : FrameLayout(context) {
    /** Where a tapped link goes, and what a hold does; read while the page is here. */
    var onOpen: (String) -> Unit = {}
    var hold: (() -> Unit)? = null

    val holder: PageHolder = object : PageHolder(context) {
        override fun size() = width to height
    }

    init {
        addView(object : View(context) {
            override fun onDetachedFromWindow() {
                super.onDetachedFromWindow()
                onLeave(this@PageSlot)
            }
        }, 0, 0)
        addView(holder, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        addView(object : View(context) {
            override fun onAttachedToWindow() {
                super.onAttachedToWindow()
                onEnter(this@PageSlot)
            }
        }, 0, 0)
    }
}

/**
 * Where a window keeps the pages no card draws now: in the window and
 * visible, so they run on as they were, at the size they had, but past its
 * edge, out of reach of touches, focus and accessibility.
 */
internal class PageParking(context: Context) : PageHolder(context) {
    init {
        translationX = AWAY
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        descendantFocusability = FOCUS_BLOCK_DESCENDANTS
    }

    override fun size(): Pair<Int, Int>? = null
    override fun dispatchTouchEvent(event: MotionEvent) = false

    private companion object {
        const val AWAY = 100_000f
    }
}
