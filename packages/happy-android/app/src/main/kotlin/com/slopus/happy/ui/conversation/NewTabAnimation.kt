package com.slopus.happy.ui.conversation

import androidx.annotation.RawRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.AnimatedArtImage

/**
 * The New Tab list's pictures: the app's own state animations, full colour
 * and untinted, the same files on desktop and iOS. The magic wand rests on
 * its first frame, as it does over new work ([com.slopus.happy.ui.components.StateArt.Action]).
 * Document's memo and Todo list's checkmark are Telegram stickers Steve chose
 * (2026-12-28), also those tasks' default mark ([com.slopus.happy.ui.content.ContentMark]).
 */
enum class NewTabAnimation(@RawRes val raw: Int, val restsOnFirstFrame: Boolean = false) {
    Thread(R.raw.state_robot),
    Channel(R.raw.state_mirror_ball),
    Dm(R.raw.state_open_hands),
    Document(R.raw.state_memo),
    TodoList(R.raw.state_checkmark),
    Spaces(R.raw.state_magic_wand, restsOnFirstFrame = true),
    Plugins(R.raw.state_sparkles),
    Automations(R.raw.state_owl),
    Widgets(R.raw.state_tickets),
    Artifacts(R.raw.state_cloud_variation),
    Activity(R.raw.state_llama),
    Quests(R.raw.state_confetti_ball),
    Handbook(R.raw.state_tree),
    Memory(R.raw.state_alien_monster),
    Files(R.raw.state_closed_lock),
}

object NewTabAnimationTags {
    fun of(animation: NewTabAnimation) = "newTab.animation.${animation.name}"
}

/**
 * [animation] in its row's fixed [size] box, from its rendered WebP
 * ([AnimatedArtImage]), played as a state picture plays: once each time [requested] passes the plays it
 * has finished (the row asks once as the page shows and once per tap),
 * else its still frame, and only that with animations off. The row takes
 * the tap; the box never changes size.
 */
@Composable
fun NewTabAnimated(animation: NewTabAnimation, requested: Int, size: Dp) {
    AnimatedArtImage(
        animation.raw, requested, onReplay = null,
        modifier = Modifier.testTag(NewTabAnimationTags.of(animation)),
        size = size, restsOnFirstFrame = animation.restsOnFirstFrame,
    )
}
