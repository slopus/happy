package com.slopus.happy.ui.connection

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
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
import androidx.compose.runtime.mutableStateOf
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
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.start.StartControl
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

/** Where [CloudWaitlistScreen] is: the handle asked for, or reserved with the waitlist joined. */
enum class CloudWaitlist {
    /** Asked to reserve a handle and join. */
    Pending,
    /** The server reserved and on its waitlist: the handle secured, and the way to pair a computer meanwhile. */
    Joined,
}

object CloudWaitlistTags {
    const val PICTURE = "cloudWaitlist.picture"
    const val TICKET = "cloudWaitlist.ticket"
    const val HANDLE = "cloudWaitlist.handle"
    const val X = "cloudWaitlist.x"
    const val DISCORD = "cloudWaitlist.discord"
    /** The check in the field once the handle is reserved. */
    const val RESERVED = "cloudWaitlist.reserved"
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
    /** The check at the field's end once the handle is reserved. */
    val reserved = 22.dp
    /** Kirill on X: the handle the Help menu's DM is to. */
    const val X_URL = "https://x.com/bra1n_dump"
    /** Happy's Discord, the Help menu's. */
    const val DISCORD_URL = "https://discord.gg/fX9WBAhyfD"
}

/**
 * Happy Cloud's waitlist, in the first server's Create's place while
 * Happy Cloud keeps new servers on it: reserve the server's handle, which
 * creates the server (`POST /v1/servers`) and signs in to it, whose
 * answer is its waitlist. The ticket stub, small, stays over the words
 * with the keyboard up where it fits; then a short note from Kirill,
 * left-aligned, the handle's field ([handle], not focused for them, desktop's fixed `@` before it) with
 * what the name check says under it ([availability]), and the sign-off on
 * one line: "[picture] Kirill, Happy co-founder" with X and Discord
 * ([onOpen]). Reserve and join ([onJoin]) follows them in the same scroll,
 * enabled once the handle is free, and spins while it joins. Under it,
 * the address he will write to, in bold, where it is known. With the
 * keyboard up the page scrolls to its end, as iOS's: the address over the
 * keyboard, the button and the field above it. A join that didn't go
 * through says so over the top ([failed]): the service's own sentence
 * where it gave one ([message]).
 *
 * Joined, the page changes in place: the title says the handle is
 * secured, his note holds it and says where he will write (the address,
 * in bold, now in the note), the field shows it read-only with a green
 * check at its end and nothing under it (its room kept), and the button,
 * in the same place, is Pair my computer ([onPair]), with "Cloud is great,
 * but local Happy ain't bad either!" straight over it.
 */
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
    /** Joined: the start screen's Pair my computer, while the server keeps them waiting. */
    onPair: () -> Unit,
    /** What the service said of a join it refused, shown in [failed]'s place of words. */
    message: String? = null,
    /** [handle] is still being typed: nothing is said of it until the person pauses. */
    typing: Boolean = false,
) {
    // Kept on one line: no break at its @ or dots.
    val address = email?.takeIf { it.isNotBlank() }?.replace(".", "\u2060.\u2060")?.replace("@", "\u2060@\u2060")
    val contact = address?.let { stringResource(R.string.cloud_account_waitlist_contact, it) }
    val footnote = remember(contact, address) { contact?.let { bold(it, address!!) } }
    val joined = waitlist == CloudWaitlist.Joined
    val at = "@$handle"
    val joinedBody = if (address != null) stringResource(R.string.cloud_account_waitlist_joined_body, at, address) else stringResource(R.string.cloud_account_waitlist_joined_body_no_email, at)
    val richBody = remember(joinedBody, address) { address?.let { bold(joinedBody, it) } }
    var help by remember { mutableStateOf(false) }
    if (help) GetHelpAlert(onDismiss = { help = false })
    val ready = !joined && !joining && availability == CloudName.Available && CloudNames.valid(handle)
    CloudFrame(
        title = if (joined) stringResource(R.string.cloud_account_waitlist_joined_title, at) else stringResource(R.string.cloud_account_waitlist_title),
        body = if (joined) joinedBody else stringResource(R.string.cloud_account_waitlist_body),
        // Joined, the address he will write to is in his note, in bold.
        richBody = if (joined) richBody else null,
        onBack = onBack,
        // The bar its neighbours have: back, and the ⋮ with Get help.
        menu = listOf(CloudAction(stringResource(R.string.onboarding_get_help), { help = true }, icon = Ionicon.HelpCircleOutline)),
        // The ticket stub over the words, staying with the keyboard up where it fits.
        top = { Ticket() },
        // Never hidden: with the keyboard up it scrolls up with the words.
        keepsTop = true,
        // One scroll, the field and the button in it: its end over the keyboard as it comes up.
        endWithKeyboard = true,
        // Joined, the same button in the same place: Pair my computer, the line over it growing upward.
        primary = if (joined) {
            CloudAction(stringResource(R.string.start_computer_action), onPair)
        } else {
            CloudAction(stringResource(R.string.cloud_account_waitlist_join), onJoin, enabled = ready, loading = joining)
        },
        lead = if (joined) stringResource(R.string.cloud_account_waitlist_local) else null,
        footnote = footnote,
        // Said in the note once joined; its room kept, so the button stays where it was.
        footnoteHidden = joined,
        notice = if (failed) CloudNotice(message ?: stringResource(R.string.cloud_account_waitlist_join_failed, at), onCloseFailure) else null,
        columnMaxWidth = CloudProfileSpec.columnMaxWidth,
        bodyMinLines = 2,
        // A note from him, read as prose: left-aligned.
        textAlign = TextAlign.Start,
    ) {
        Signed(onOpen)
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
            // With the keyboard up the field comes into view with its status under it, clear of the edge's fade.
            statusBelow = CloudWaitlistSpec.statusRoom,
            trailing = if (joined) {
                { Reserved(at) }
            } else null,
        )
        HandleStatus(handle, availability, checkFailed, joined, typing)
    }
}

/** [text] with [part] in it set in bold. */
private fun bold(text: String, part: String) = buildAnnotatedString {
    append(text)
    val at = text.indexOf(part)
    if (at >= 0) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), at, at + part.length)
}

/** The handle reserved: a green check at the field's end, said as the reservation. */
@Composable
private fun Reserved(handle: String) {
    Icon(
        Ionicon.CheckmarkCircle,
        CloudWaitlistSpec.reserved,
        HappyTheme.colors.success,
        Modifier.testTag(CloudWaitlistTags.RESERVED),
        contentDescription = stringResource(R.string.cloud_account_waitlist_handle_reserved, handle),
    )
}

/** The ticket stub, played once as the page opens. */
@Composable
private fun Ticket() {
    var plays by rememberSaveable { mutableIntStateOf(1) }
    SceneAnimation(R.raw.state_tickets, plays, { plays = it + 1 }, Modifier.testTag(CloudWaitlistTags.TICKET), size = CloudWaitlistSpec.ticket)
}

/** What the name check says of [handle], in its kept room: nothing while empty, nor once joined. */
@Composable
private fun HandleStatus(handle: String, availability: CloudName?, checkFailed: Boolean, joined: Boolean, typing: Boolean) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    // Quiet, on the gradient's own palette: no bright green or red (Kirill).
    val good = if (dark) CloudWaitlistSpec.darkGood else CloudWaitlistSpec.lightGood
    val bad = if (dark) CloudWaitlistSpec.darkBad else CloudWaitlistSpec.lightBad
    val at = "@$handle"
    val (text, color) = when {
        // Nothing yet, or reserved (the field's check says so): its room kept, nothing said.
        joined || handle.isEmpty() -> "" to null
        typing && !CloudNames.valid(handle) -> "" to null
        !CloudNames.valid(handle) -> stringResource(R.string.cloud_account_waitlist_handle_rules) to bad
        checkFailed -> stringResource(R.string.cloud_account_waitlist_handle_check_failed, at) to bad
        availability == null -> stringResource(R.string.cloud_account_waitlist_handle_checking, at) to null
        availability == CloudName.Available -> stringResource(R.string.cloud_account_waitlist_handle_available, at) to good
        availability == CloudName.Taken -> stringResource(R.string.cloud_account_waitlist_handle_taken, at) to bad
        availability == CloudName.Reserved -> stringResource(R.string.cloud_account_waitlist_handle_unavailable, at) to bad
        else -> stringResource(R.string.cloud_account_waitlist_handle_rules) to bad
    }
    val ink = if (colors.dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxWidth().heightIn(min = CloudWaitlistSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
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

