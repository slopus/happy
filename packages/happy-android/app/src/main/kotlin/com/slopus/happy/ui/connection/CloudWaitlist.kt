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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.unit.Dp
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
    /** The picture in the sign-off, an invite's inviter's. */
    val picture = 24.dp
    val signatureGap = 8.dp
    val signature = happyTextStyle(fontSize = 15, lineHeight = 20)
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
 * answer is its waitlist. The Letter template ([StepTemplate.Letter]): the ticket stub over the
 * title on the hero line, a short note from Kirill in one paragraph, left-aligned, over his sign-off ("[picture]
 * Kirill, Happy co-founder"), then the handle's field ([handle], desktop's fixed `@` before it, never
 * focused on arrival: the note comes first) with what the name check says under it
 * ([availability]). His note says he will email the address, in bold, when it is their turn, or
 * else hold the handle till then. Reserve and join ([onJoin]) is on the bottom line (Kirill, 2026-12-06), and
 * over the keyboard with the field over it while that is up; it is enabled once the handle is free, and spins while it joins. A join that didn't go through says so over the top
 * ([failed]): the service's own sentence where it gave one ([message]).
 *
 * Joined, the page changes in place, nothing moving: "You're on the waitlist!", the same
 * note, the field read-only, its handle and `@` faded, "Secured" and a green check at its end,
 * nothing said under it; the button, in the same place, is Set up Happy on my machine ([onPair], the
 * start screen's Pair my computer screen), none with a connection already on the phone; and between the field and it,
 * at least 24 over it, in room kept empty until then, "Don’t want to wait your turn? Just message me :D" over one centred row:
 * Email me ([onEmail], a mail to [CloudWaitlistSpec.EMAIL] asking in, its subject and opening line
 * written for them ([cloudWaitlistMailto])) and X and Discord ([onOpen]), glass, 44 tall.
 */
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
        template = StepTemplate.Letter,
        title = stringResource(if (joined) R.string.cloud_account_waitlist_joined_title else R.string.cloud_account_waitlist_title),
        body = body,
        richBody = richBody,
        // One ✕ in the Back slot, as on iOS: it signs out on the way in, or closes.
        onBack = null,
        leadingClose = CloudAction(stringResource(R.string.start_close), onBack, tag = CloudWaitlistTags.CLOSE, control = com.slopus.happy.analytics.Control.Close),
        // The ticket stub over the words, never hidden: with the keyboard up it scrolls up with the words.
        top = { Ticket(it) },
        // A note from him, read as prose, over his sign-off.
        signOff = { Signed() },
        // Joined, the same button in the same place: set up Happy on the computer.
        // Joined with a connection already on the phone: nothing to set up meanwhile, so no button.
        primary = if (joined) {
            if (connected) null else CloudAction(stringResource(R.string.cloud_account_waitlist_pair), onPair, control = com.slopus.happy.analytics.Control.WelcomeMyComputer)
        } else {
            CloudAction(stringResource(R.string.cloud_account_waitlist_join), onJoin, enabled = ready, loading = joining, control = com.slopus.happy.analytics.Control.Continue)
        },
        primaryRoom = stringResource(if (joined) R.string.cloud_account_waitlist_join else R.string.cloud_account_waitlist_pair),
        // Joined, the ways to reach him, in room kept from the start: nothing moves.
        after = { Reach({ email(mailto) }, onOpen) },
        afterSeen = joined,
        notice = if (failed) CloudNotice(message ?: stringResource(R.string.cloud_account_waitlist_join_failed, at), onCloseFailure) else null,
    ) {
        // Never focused for them: his note is read first.
        val editable = !joined && !joining
        CloudField(
            handle,
            onHandle,
            stringResource(R.string.cloud_name_placeholder),
            CloudWaitlistTags.HANDLE,
            enabled = editable,
            keyboard = KeyboardType.Uri,
            ime = ImeAction.Done,
            // Desktop's: a fixed @, the cursor after it.
            prefix = "@",
            onIme = { if (ready) onJoin() },
            trailing = if (joined) {
                { Reserved() }
            } else null,
            textColor = if (joined) HappyTheme.colors.input.text.copy(alpha = CloudWaitlistSpec.RESERVED_ALPHA) else androidx.compose.ui.graphics.Color.Unspecified,
        )
        HandleStatus(handle, availability, checkFailed, joined, typing)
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
            style = CloudSpec.status.copy(lineBreak = LineBreak.Heading),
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
private fun Ticket(size: Dp) {
    var plays by rememberSaveable { mutableIntStateOf(1) }
    SceneAnimation(R.raw.state_tickets, plays, { plays = it + 1 }, Modifier.testTag(CloudWaitlistTags.TICKET), size = size)
}

/** What the name check says of [handle]: nothing while empty, nor once joined (the field's end says it). */
@Composable
private fun HandleStatus(handle: String, availability: CloudName?, checkFailed: Boolean, joined: Boolean, typing: Boolean) {
    val at = "@$handle"
    val (text, tone) = when {
        joined || handle.isEmpty() || typing && !CloudNames.valid(handle) -> null to StatusTone.Quiet
        !CloudNames.valid(handle) -> stringResource(R.string.cloud_account_waitlist_handle_rules) to StatusTone.Bad
        checkFailed -> stringResource(R.string.cloud_account_waitlist_handle_check_failed, at) to StatusTone.Bad
        availability == null -> stringResource(R.string.cloud_account_waitlist_handle_checking, at) to StatusTone.Quiet
        availability == CloudName.Available -> stringResource(R.string.cloud_account_waitlist_handle_available, at) to StatusTone.Good
        availability == CloudName.Taken -> stringResource(R.string.cloud_account_waitlist_handle_taken, at) to StatusTone.Bad
        availability == CloudName.Reserved -> stringResource(R.string.cloud_account_waitlist_handle_unavailable, at) to StatusTone.Bad
        else -> stringResource(R.string.cloud_account_waitlist_handle_rules) to StatusTone.Bad
    }
    StatusLine(text, tone)
}

/** The sign-off on one line: Kirill's small round picture and who he is. */
@Composable
private fun Signed() {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    Row(Modifier.fillMaxWidth().testTag(CloudWaitlistTags.SIGNED), verticalAlignment = Alignment.CenterVertically) {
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

