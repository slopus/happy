package com.slopus.happy.ui.connection

import androidx.compose.foundation.Image
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudWaitlist
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.start.StartControl
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object CloudWaitlistTags {
    const val PICTURE = "cloudWaitlist.picture"
    const val TICKET = "cloudWaitlist.ticket"
    const val HANDLE = "cloudWaitlist.handle"
    const val X = "cloudWaitlist.x"
    const val DISCORD = "cloudWaitlist.discord"
}

object CloudWaitlistSpec {
    /** The ticket stub: smaller than a step's scene, so it stays over the field with the keyboard up. */
    val ticket = 96.dp
    /** The picture in the sign-off, an invite's inviter's. */
    val picture = 24.dp
    val signatureGap = 8.dp
    val signature = happyTextStyle(fontSize = 15, lineHeight = 20)
    /** The status under the handle: one line's room, kept whatever it says. */
    val statusRoom = 20.dp
    val status = happyTextStyle(fontSize = 14, lineHeight = 18)
    /** A handle that is free: the palette's violet, deep enough to read on the gradient. */
    val lightGood = androidx.compose.ui.graphics.Color(0xFF5B21B6)
    val darkGood = androidx.compose.ui.graphics.Color(0xFFC4B5FD)
    /** One that isn't: a muted rose, not an alarm. */
    val lightBad = androidx.compose.ui.graphics.Color(0xFF9F3A5C)
    val darkBad = androidx.compose.ui.graphics.Color(0xFFF0A3BC)
    /** Kirill on X: the handle the Help menu's DM is to. */
    const val X_URL = "https://x.com/bra1n_dump"
    /** Happy's Discord, the Help menu's. */
    const val DISCORD_URL = "https://discord.gg/fX9WBAhyfD"
}

/**
 * Happy Cloud's waitlist, in Your servers' place while the API holds the
 * account on it ([com.slopus.happy.connection.CloudMe.waitlist]): join and
 * reserve the server's handle. The ticket stub, small, stays over the words
 * with the keyboard up where it fits; then a short note from Kirill,
 * left-aligned, the handle's field ([handle], not focused for them, desktop's fixed `@` before it) with
 * what the name check says under it ([availability]), and the sign-off on
 * one line: "[picture] Kirill, Happy co-founder" with X and Discord
 * ([onOpen]). Join & reserve ([onJoin]) is held at the bottom over the
 * keyboard, enabled once the handle is free, spins while it joins, then
 * greys out done; the field then shows the handle reserved, read-only, and
 * nothing else changes. Under it, the address he will write to, in bold,
 * where it is known. A join that didn't go through says so over the top
 * ([failed]). Back signs the account out, as Your servers' does.
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
internal fun CloudWaitlistScreen(
    waitlist: CloudWaitlist,
    email: String?,
    handle: String,
    availability: CloudName?,
    /** The last name check couldn't be asked (offline). */
    checkFailed: Boolean,
    onHandle: (String) -> Unit,
    joining: Boolean,
    failed: Boolean,
    onJoin: () -> Unit,
    onCloseFailure: () -> Unit,
    onOpen: (String) -> Unit,
    onBack: () -> Unit,
) {
    // Kept on one line: no break at its @ or dots.
    val address = email?.takeIf { it.isNotBlank() }?.replace(".", "\u2060.\u2060")?.replace("@", "\u2060@\u2060")
    val contact = address?.let { stringResource(R.string.cloud_account_waitlist_contact, it) }
    val footnote = remember(contact, address) {
        contact?.let {
            buildAnnotatedString {
                append(it)
                val at = it.indexOf(address!!)
                if (at >= 0) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), at, at + address.length)
            }
        }
    }
    val joined = waitlist == CloudWaitlist.Joined
    val ready = !joined && !joining && availability == CloudName.Available && CloudNames.valid(handle)
    CloudFrame(
        title = stringResource(R.string.cloud_account_waitlist_title),
        body = stringResource(R.string.cloud_account_waitlist_body),
        onBack = onBack,
        // The ticket stub over the words, staying with the keyboard up where it fits.
        top = { Ticket() },
        // Never hidden: with the keyboard up it scrolls up with the words.
        keepsTop = true,
        primary = CloudAction(
            stringResource(if (joined) R.string.cloud_account_waitlist_joined else R.string.cloud_account_waitlist_join),
            onJoin,
            enabled = ready,
            loading = joining,
        ),
        footnote = footnote,
        notice = if (failed) CloudNotice(stringResource(R.string.cloud_account_waitlist_join_failed, "@$handle"), onCloseFailure) else null,
        columnMaxWidth = CloudProfileSpec.columnMaxWidth,
        bodyMinLines = 2,
        // A note from him, read as prose: left-aligned.
        textAlign = TextAlign.Start,
        // Join held over the keyboard, as Create your server's Create.
        pinActions = true,
    ) {
        Signed(onOpen)
        // Tapped into with the keyboard coming up: the field and what is said of it come into view, the ticket scrolling up above.
        val inView = remember { BringIntoViewRequester() }
        var focused by remember { mutableStateOf(false) }
        val ime = WindowInsets.isImeVisible
        LaunchedEffect(focused, ime) { if (focused) inView.bringIntoView() }
        Column(Modifier.fillMaxWidth().bringIntoViewRequester(inView).onFocusChanged { focused = it.hasFocus }) {
        CloudField(
            handle,
            onHandle,
            stringResource(R.string.cloud_name_placeholder),
            CloudWaitlistTags.HANDLE,
            enabled = !joined && !joining,
            keyboard = KeyboardType.Uri,
            ime = ImeAction.Done,
            // Desktop's: a fixed @, the cursor after it.
            prefix = "@",
            onIme = { if (ready) onJoin() },
            statusBelow = CloudWaitlistSpec.statusRoom,
        )
        HandleStatus(handle, availability, checkFailed, joined)
        }
    }
}

/** The ticket stub, played once as the page opens. */
@Composable
private fun Ticket() {
    var plays by rememberSaveable { mutableIntStateOf(1) }
    SceneAnimation(R.raw.state_tickets, plays, { plays = it + 1 }, Modifier.testTag(CloudWaitlistTags.TICKET), size = CloudWaitlistSpec.ticket)
}

/** What the name check says of [handle], in its kept room: a hint while empty; reserved once joined. */
@Composable
private fun HandleStatus(handle: String, availability: CloudName?, checkFailed: Boolean, joined: Boolean) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    // Quiet, on the gradient's own palette: no bright green or red (Kirill).
    val good = if (dark) CloudWaitlistSpec.darkGood else CloudWaitlistSpec.lightGood
    val bad = if (dark) CloudWaitlistSpec.darkBad else CloudWaitlistSpec.lightBad
    val at = "@$handle"
    val (text, color) = when {
        joined -> stringResource(R.string.cloud_account_waitlist_handle_reserved, at) to good
        // Nothing yet: its room kept, nothing said.
        handle.isEmpty() -> "" to null
        !CloudNames.valid(handle) -> stringResource(R.string.cloud_account_waitlist_handle_rules) to bad
        checkFailed -> stringResource(R.string.cloud_account_waitlist_handle_check_failed, at) to bad
        availability == null -> stringResource(R.string.cloud_account_waitlist_handle_checking, at) to null
        availability == CloudName.Available -> stringResource(R.string.cloud_account_waitlist_handle_available, at) to good
        availability == CloudName.Taken -> stringResource(R.string.cloud_account_waitlist_handle_taken, at) to bad
        availability == CloudName.Reserved -> stringResource(R.string.cloud_account_waitlist_handle_unavailable, at) to bad
        else -> stringResource(R.string.cloud_account_waitlist_handle_rules) to bad
    }
    val ink = if (colors.dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = CloudWaitlistSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
        Text(text, style = CloudWaitlistSpec.status, color = color ?: ink.copy(alpha = StartSpec.SECONDARY_ALPHA), textAlign = TextAlign.Center)
    }
}

/** The sign-off on one line: Kirill's small round picture, who he is, and where to find him. */
@Composable
private fun Signed(onOpen: (String) -> Unit) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Image(
            painterResource(R.drawable.cloud_waitlist_kirill),
            // The name beside it says who it is.
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(CloudWaitlistSpec.picture).clip(CircleShape).testTag(CloudWaitlistTags.PICTURE),
        )
        Spacer(Modifier.width(CloudWaitlistSpec.signatureGap))
        Text(
            stringResource(R.string.cloud_account_waitlist_signature),
            style = CloudWaitlistSpec.signature,
            color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        StartControl(Ionicon.LogoX, "Kirill on X", ink, { onOpen(CloudWaitlistSpec.X_URL) }, Modifier.testTag(CloudWaitlistTags.X))
        StartControl(Ionicon.LogoDiscord, "Happy on Discord", ink, { onOpen(CloudWaitlistSpec.DISCORD_URL) }, Modifier.testTag(CloudWaitlistTags.DISCORD))
    }
}

