package com.slopus.happy.ui.connection

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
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
import com.slopus.happy.ui.components.SceneAnimation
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
    /** The sign-off's row, under the note. */
    const val SIGNED = "cloudWaitlist.signed"
    const val TICKET = "cloudWaitlist.ticket"
    const val HANDLE = "cloudWaitlist.handle"
    /** Joined: "Don’t want to wait your turn? …" over the ways to reach Kirill. */
    const val MESSAGE = "cloudWaitlist.message"
    /** Joined: Email me, X and Discord in one centred row. */
    const val REACH = "cloudWaitlist.reach"
    const val EMAIL = "cloudWaitlist.email"
    const val X = "cloudWaitlist.x"
    const val DISCORD = "cloudWaitlist.discord"
    /** "Secured" and its check at the field's end once the handle is reserved. */
    const val RESERVED = "cloudWaitlist.reserved"
    const val CLOSE = "cloudWaitlist.close"
}

object CloudWaitlistSpec {
    /** The ticket stub: smaller than a step's scene, so it stays over the field with the keyboard up. */
    val ticket = 96.dp
    /** The picture in the sign-off, an invite's inviter's. */
    val picture = 24.dp
    val signatureGap = 8.dp
    val signature = happyTextStyle(fontSize = 15, lineHeight = 20)
    /** The sign-off under his note: closer than the column's gap, the two read as one. */
    val signedGap = 8.dp
    /** The handle's field under the sign-off. */
    val fieldGap = 20.dp
    /** The status under the field (docs/full-screen-steps.md, field → status line). */
    val statusGap = 8.dp
    /** The status under the handle: one line's room, kept whatever it says. */
    val statusRoom = 20.dp
    val status = happyTextStyle(fontSize = 14, lineHeight = 18)
    /** Joined: "Don’t want to wait…" over the ways to reach him. */
    val messageGap = 10.dp
    /** Email me, and X and Discord beside it: glass, as tall as the bar's controls. */
    val reach = 44.dp
    val reachGap = 8.dp
    val emailMinWidth = 168.dp
    val emailPadding = 24.dp
    val reachIcon = 20.dp
    val email = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    /** Joined, "Secured" before the check at the field's end. */
    val secured = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val securedGap = 6.dp
    /** Joined, the handle and its @ faded: read-only. */
    const val RESERVED_ALPHA = 0.55f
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
    // TODO: confirm address with Kirill
    /** Kirill's address, for Email me. */
    const val EMAIL = "kirill@happy.engineering"
}

/**
 * Happy Cloud's waitlist, in the first server's Create's place while
 * Happy Cloud keeps new servers on it: reserve the server's handle, which
 * creates the server (`POST /v1/servers`) and signs in to it, whose
 * answer is its waitlist. The ticket stub and the title where the
 * Happy Cloud welcome has its art and title (`spread`), in every state; then a short note from Kirill in one
 * paragraph, left-aligned, his sign-off 8 under it ("[picture] Kirill, Happy co-founder"), the
 * handle's field 20 under that ([handle], focused on entry while editable, desktop's fixed `@` before it) with
 * what the name check says 8 under it ([availability]), stacked from the top. His note
 * says he will email the address, in bold, when it is their turn, or else hold the handle
 * till then. Reserve and join ([onJoin])
 * follows them in the same scroll, enabled once the handle is free, and
 * spins while it joins. With the keyboard up the page scrolls to its end,
 * as iOS's: the button over the keyboard, the field above it. A join that
 * didn't go through says so over the top ([failed]): the service's own
 * sentence where it gave one ([message]).
 *
 * Joined, the page changes in place, nothing moving: "You're on the waitlist!", the same
 * note, the field read-only, its handle and `@` faded, "Secured" and a green check at its end,
 * nothing said under it; then, in room that was empty, "Don’t want to wait your turn? Just
 * message me :D" 28 under the status's room, and 10 under that one centred row: Email me
 * ([onEmail], a mail to [CloudWaitlistSpec.EMAIL] asking in, its subject and opening line written for them
 * ([cloudWaitlistMailto])) and X and Discord ([onOpen]), glass, 44
 * tall, kept 24 over the button on a short screen (`CloudFrame`'s `after`). The button, in the
 * same place, is Set up Happy on my machine ([onPair], the start screen's Pair my computer
 * screen); with a connection already on the phone there is none, and the row stays where it is.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CloudWaitlistScreen(
    waitlist: CloudWaitlist,
    email: String?,
    handle: String,
    availability: CloudName? = CloudName.Available,
    /** The last name check couldn't be asked (offline). */
    checkFailed: Boolean = false,
    onHandle: (String) -> Unit = {},
    joining: Boolean = false,
    failed: Boolean = false,
    onJoin: () -> Unit = {},
    onCloseFailure: () -> Unit = {},
    onOpen: (String) -> Unit,
    onBack: () -> Unit,
    /** Joined: the start screen's Pair my computer screen, while the server keeps them waiting. */
    onPair: () -> Unit,
    /** What the service said of a join it refused, shown in [failed]'s place of words. */
    message: String? = null,
    /** The phone already has a usable connection: joined, it offers no setup meanwhile. */
    connected: Boolean = false,
    /** Opened over home (the account menu's row): [onBack] closes the page. The bar's ✕ is the same either way. */
    @Suppress("UNUSED_PARAMETER") closes: Boolean = false,
    /** [handle] is still being typed: nothing is said of it until the person pauses. */
    typing: Boolean = false,
    /** Joined, Email me: the `mailto:` URI to open ([cloudWaitlistMailto]). Null opens it from here ([emailTo]). */
    onEmail: ((String) -> Unit)? = null,
) {
    // Kept on one line: no break at its @ or dots.
    val address = email?.takeIf { it.isNotBlank() }?.replace(".", "\u2060.\u2060")?.replace("@", "\u2060@\u2060")
    // His note in one paragraph: the beta, then reserving and where he will write, the address in bold.
    val then = if (address != null) stringResource(R.string.cloud_account_waitlist_body_email, address) else stringResource(R.string.cloud_account_waitlist_body_no_email)
    val beta = stringResource(R.string.cloud_account_waitlist_body)
    // Sentences in Chinese and Japanese run on without a space.
    val body = beta + (if (beta.endsWith('。')) "" else " ") + then
    val richBody = remember(body, address) { address?.let { bold(body, it) } }
    val joined = waitlist == CloudWaitlist.Joined
    val at = "@$handle"
    val context = LocalContext.current
    val email = onEmail ?: { mailto: String -> emailTo(context, mailto) }
    val mailto = cloudWaitlistMailto(
        CloudWaitlistSpec.EMAIL,
        stringResource(R.string.cloud_account_waitlist_email_subject, at),
        stringResource(R.string.cloud_account_waitlist_email_body, at),
    )
    val ready = !joined && !joining && availability == CloudName.Available && CloudNames.valid(handle)
    CloudFrame(
        title = stringResource(if (joined) R.string.cloud_account_waitlist_joined_title else R.string.cloud_account_waitlist_title),
        body = body,
        richBody = richBody,
        // One ✕ in the Back slot, as on iOS: it signs out on the way in, or closes.
        onBack = null,
        leadingClose = CloudAction(stringResource(R.string.start_close), onBack, tag = CloudWaitlistTags.CLOSE, control = com.slopus.happy.analytics.Control.Close),
        // The ticket stub over the words, never hidden: with the keyboard up it scrolls up with the words.
        top = { Ticket() },
        // The ticket under the bar, the title under it, the room left between the rest.
        spread = true,
        // Joined, the same button in the same place: set up Happy on the computer.
        // Joined with a connection already on the phone: nothing to set up meanwhile, so no button.
        primary = if (joined) {
            if (connected) null else CloudAction(stringResource(R.string.cloud_account_waitlist_pair), onPair, control = com.slopus.happy.analytics.Control.WelcomeMyComputer)
        } else {
            CloudAction(stringResource(R.string.cloud_account_waitlist_join), onJoin, enabled = ready, loading = joining, control = com.slopus.happy.analytics.Control.Continue)
        },
        // Joined, the ways to reach him, in room kept empty while asking (with the keyboard down), so nothing moves.
        after = if (joined || !WindowInsets.isImeVisible) {
            { if (joined) Reach({ email(mailto) }, onOpen) else Unseen { Reach({}, {}) } }
        } else null,
        notice = if (failed) CloudNotice(message ?: stringResource(R.string.cloud_account_waitlist_join_failed, at), onCloseFailure) else null,
        columnMaxWidth = CloudProfileSpec.columnMaxWidth,
        bodyMinLines = 2,
        // A note from him, read as prose: left-aligned.
        textAlign = TextAlign.Start,
    ) {
        // His sign-off his note's, closer than the column's gap; the field under it.
        Signed(Modifier.closerBy(CloudSpec.gap - CloudWaitlistSpec.signedGap).padding(bottom = CloudWaitlistSpec.fieldGap - CloudSpec.gap))
        val focus = remember { FocusRequester() }
        val editable = !joined && !joining
        LaunchedEffect(editable) { if (editable) focus.requestFocus() }
        CloudField(
            handle,
            onHandle,
            stringResource(R.string.cloud_name_placeholder),
            CloudWaitlistTags.HANDLE,
            enabled = editable,
            modifier = Modifier.focusRequester(focus),
            keyboard = KeyboardType.Uri,
            ime = ImeAction.Done,
            // Desktop's: a fixed @, the cursor after it.
            prefix = "@",
            onIme = { if (ready) onJoin() },
            // With the keyboard up the field comes into view with its status under it, clear of the edge's fade.
            statusBelow = CloudWaitlistSpec.statusRoom,
            trailing = if (joined) {
                { Reserved() }
            } else null,
            textColor = if (joined) HappyTheme.colors.input.text.copy(alpha = CloudWaitlistSpec.RESERVED_ALPHA) else androidx.compose.ui.graphics.Color.Unspecified,
        )
        HandleStatus(handle, availability, checkFailed, joined, typing, Modifier.closerBy(CloudSpec.gap - CloudWaitlistSpec.statusGap))
    }
}

/** A `mailto:` to [address] with its [subject] and [body] in the URI itself, which every ACTION_SENDTO app reads. */
internal fun cloudWaitlistMailto(address: String, subject: String, body: String) =
    "mailto:$address?subject=${Uri.encode(subject)}&body=${Uri.encode(body)}"

/** Opens the phone's mail app on [mailto] ([cloudWaitlistMailto]). */
internal fun emailTo(context: Context, mailto: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse(mailto)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
    }
}

/** Drawn [by] higher, and that much shorter, than the column's gap would put it. */
private fun Modifier.closerBy(by: Dp) = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val up = by.roundToPx()
    layout(placeable.width, placeable.height - up) { placeable.place(0, -up) }
}

/** [content] measured and never placed: its room, nothing seen or heard. */
@Composable
private fun Unseen(content: @Composable () -> Unit) {
    Layout({ Box(Modifier.clearAndSetSemantics { hideFromAccessibility() }) { content() } }) { measurables, constraints ->
        val placeable = measurables.single().measure(constraints)
        layout(placeable.width, placeable.height) {}
    }
}

/**
 * Joined: "Don’t want to wait your turn? Just message me :D", centred, and
 * [CloudWaitlistSpec.messageGap] under it one centred row of glass: Email me
 * ([onEmail]), then X and Discord ([onOpen]).
 */
@Composable
private fun Reach(onEmail: () -> Unit, onOpen: (String) -> Unit) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            stringResource(R.string.cloud_account_waitlist_message),
            style = CloudWaitlistSpec.status.copy(lineBreak = LineBreak.Heading),
            color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().testTag(CloudWaitlistTags.MESSAGE),
        )
        Spacer(Modifier.height(CloudWaitlistSpec.messageGap))
        Row(Modifier.testTag(CloudWaitlistTags.REACH), horizontalArrangement = Arrangement.spacedBy(CloudWaitlistSpec.reachGap), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier
                    .heightIn(min = CloudWaitlistSpec.reach)
                    .widthIn(min = CloudWaitlistSpec.emailMinWidth)
                    .glass(RoundedCornerShape(percent = 50))
                    .clickable(role = Role.Button, onClick = onEmail)
                    .testTag(CloudWaitlistTags.EMAIL)
                    .padding(horizontal = CloudWaitlistSpec.emailPadding),
                horizontalArrangement = Arrangement.spacedBy(CloudWaitlistSpec.reachGap, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Ionicon.MailOutline, CloudWaitlistSpec.reachIcon, ink)
                Text(stringResource(R.string.cloud_account_waitlist_email), style = CloudWaitlistSpec.email, color = ink, maxLines = 1)
            }
            ReachCircle(Ionicon.LogoX, "Kirill on X", ink, Modifier.testTag(CloudWaitlistTags.X)) { onOpen(CloudWaitlistSpec.X_URL) }
            ReachCircle(Ionicon.LogoDiscord, "Happy on Discord", ink, Modifier.testTag(CloudWaitlistTags.DISCORD)) { onOpen(CloudWaitlistSpec.DISCORD_URL) }
        }
    }
}

/** A round glass target beside Email me, with [icon]. */
@Composable
private fun ReachCircle(icon: Ionicon, description: String, ink: androidx.compose.ui.graphics.Color, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier.size(CloudWaitlistSpec.reach).glass(CircleShape).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, CloudWaitlistSpec.reachIcon, ink, contentDescription = description)
    }
}

/** [text] with [part] in it set in bold. */
private fun bold(text: String, part: String) = buildAnnotatedString {
    append(text)
    val at = text.indexOf(part)
    if (at >= 0) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), at, at + part.length)
}

/** The handle reserved: "Secured" and a green check at the field's end. */
@Composable
private fun Reserved() {
    val success = HappyTheme.colors.success
    Row(Modifier.testTag(CloudWaitlistTags.RESERVED), verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(R.string.cloud_account_waitlist_secured), style = CloudWaitlistSpec.secured, color = success, maxLines = 1)
        Spacer(Modifier.width(CloudWaitlistSpec.securedGap))
        Icon(Ionicon.CheckmarkCircle, CloudWaitlistSpec.reserved, success)
    }
}

/** The ticket stub, played once as the page opens. */
@Composable
private fun Ticket() {
    var plays by rememberSaveable { mutableIntStateOf(1) }
    SceneAnimation(R.raw.state_tickets, plays, { plays = it + 1 }, Modifier.testTag(CloudWaitlistTags.TICKET), size = CloudWaitlistSpec.ticket)
}

/** What the name check says of [handle], in its kept room: nothing while empty, nor once joined (the field says it). */
@Composable
private fun HandleStatus(handle: String, availability: CloudName?, checkFailed: Boolean, joined: Boolean, typing: Boolean, modifier: Modifier) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    // Quiet, on the gradient's own palette: no bright green or red (Kirill).
    val good = if (dark) CloudWaitlistSpec.darkGood else CloudWaitlistSpec.lightGood
    val bad = if (dark) CloudWaitlistSpec.darkBad else CloudWaitlistSpec.lightBad
    val at = "@$handle"
    val (text, color) = when {
        // Reserved: the field's end says it.
        joined -> "" to null
        // Nothing yet: its room kept, nothing said.
        handle.isEmpty() -> "" to null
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
    Box(modifier.fillMaxWidth().heightIn(min = CloudWaitlistSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
        Text(text, style = CloudWaitlistSpec.status, color = color ?: ink.copy(alpha = StartSpec.SECONDARY_ALPHA), textAlign = TextAlign.Center)
    }
}

/** The sign-off on one line: Kirill's small round picture and who he is. */
@Composable
private fun Signed(modifier: Modifier) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    Row(modifier.fillMaxWidth().testTag(CloudWaitlistTags.SIGNED), verticalAlignment = Alignment.CenterVertically) {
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
    }
}

