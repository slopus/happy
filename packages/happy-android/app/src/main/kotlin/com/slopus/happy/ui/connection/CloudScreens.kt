package com.slopus.happy.ui.connection

import androidx.annotation.DrawableRes
import androidx.annotation.RawRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.input.TextFieldValue
import com.slopus.happy.ui.components.MaterialSymbols
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import com.slopus.happy.ui.start.StartControl
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.HappyMenuDivider
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.material3.ripple
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.components.HappyDropdownMenu
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentType
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.focus.onFocusChanged
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.compose.foundation.ScrollState
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.slopus.happy.R
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.NetworkDiagnosis
import com.slopus.happy.connection.openNetworkSignIn
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.RoundButtonSize
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Density
import com.slopus.happy.ui.start.SlideWordsRoom
import androidx.compose.ui.unit.Constraints
import com.slopus.happy.ui.start.IntroControls
import com.slopus.happy.ui.start.QuietWay
import com.slopus.happy.ui.start.SecondaryWay
import com.slopus.happy.ui.start.StartActions
import com.slopus.happy.ui.start.StartFrame
import com.slopus.happy.ui.start.StartGroup
import com.slopus.happy.ui.start.StartWay
import com.slopus.happy.ui.start.ConnectToggleSpec
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.ToastTone
import com.slopus.happy.ui.components.avatar.PlaceholderAvatar
import com.slopus.happy.ui.components.rememberThumbHash
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartGallery
import com.slopus.happy.ui.start.StartSlides
import com.slopus.happy.ui.start.StartSlide
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import kotlin.math.pow

object CloudTags {
    const val SKIP_ACCOUNT = "cloud.skipAccount"
    /** [CloudFrame]'s scene over the title. */
    const val ART = "cloud.art"
    const val PRIMARY = "cloud.primary"
    const val SECONDARY = "cloud.secondary"
    const val TERTIARY = "cloud.tertiary"
    /** [CloudFrame]'s words in the bar: Skip where a step has it there ([com.slopus.happy.ui.gates.StepBarAction]). */
    const val BAR_ACTION = "cloud.barAction"
    const val NAME = "cloud.name"
    const val MENU = "cloud.menu"
    /** The leading ✕ where it names no tag of its own. */
    const val CLOSE = "cloud.close"
    const val MEMBERS = "cloud.members"
    const val LEAVE = "cloud.leave"
    const val TEAMS = "cloud.teams"
    const val INVITES = "cloud.invites"
    const val INVITES_BADGE = "cloud.invites.badge"
    const val INVITE_EMAIL = "cloud.invites.email"
    const val INVITE_SEND = "cloud.invites.send"
    const val INVITE_LINK = "cloud.invites.link"
    const val INVITE_MADE_LINK = "cloud.invites.madeLink"
    const val INVITE_NOTICE = "cloud.invites.notice"
    const val NEW_TEAM = "cloud.teams.new"
    const val TEAM_MORE = "cloud.team.more"
    const val TEAM_EDIT = "cloud.team.edit"
    const val ADD_PEOPLE = "cloud.team.addPeople"
    const val ADD_PEOPLE_CONFIRM = "cloud.team.addPeople.confirm"
    const val LOGIN = "cloud.login"
    const val PASSWORD = "cloud.password"
    const val SLIDES = "cloud.slides"
    /** Your servers' + at the bar's end: Create server. */
    const val CREATE = "cloud.create"
    /** Your servers' Add account, in the bar. */
    const val ADD_ACCOUNT = "cloud.addAccount"
    /** The welcome's "Last used" on the way the last sign-in was made. */
    const val LAST_USED = "cloud.lastUsed"
    const val TITLE = "cloud.title"
    /** [CloudFrame]'s line under the actions. */
    const val FOOTNOTE = "cloud.footnote"
    /** [CloudFrame]'s line over the primary action. */
    const val LEAD = "cloud.lead"
    const val INVITE_EXPIRY = "cloud.invite.expiry"
    const val INVITE_PROBLEM = "cloud.invite.problem"
    const val INVITER = "cloud.invite.inviter"
    const val GOOGLE = "cloud.google"
    /** A welcome button's mark. */
    const val MARK = "cloud.mark"
    /** The spinner in a welcome button's mark's place, while its attempt is out. */
    const val BUSY = "cloud.busy"
    /** A Your servers row's chevron, at its end until a spinner takes its place. */
    const val CHEVRON = "cloud.chevron"
    const val EMAIL = "cloud.email"
    const val EMAIL_CODE = "cloud.email.code"
    const val EMAIL_SIGN_IN = "cloud.email.signIn"
    fun server(name: String) = "cloud.server.$name"
    fun join(name: String) = "cloud.join.$name"
    fun member(accountId: String) = "cloud.member.$accountId"
    fun agent(id: String) = "cloud.agent.$id"
    fun team(teamId: String) = "cloud.team.$teamId"
    fun teamPerson(accountId: String) = "cloud.team.person.$accountId"
    fun teamRemove(accountId: String) = "cloud.team.remove.$accountId"
    fun teamPick(accountId: String) = "cloud.team.pick.$accountId"
    fun inviteTeam(teamId: String) = "cloud.invites.team.$teamId"
    fun invite(inviteId: String) = "cloud.invites.invite.$inviteId"
    fun inviteRevoke(inviteId: String) = "cloud.invites.revoke.$inviteId"
}

/** Sizes of the Happy Cloud screens, on the first screen's gradient and type ([com.slopus.happy.ui.start.StartScreen]). */
object CloudSpec {
    val sidePadding = 24.dp
    val columnMaxWidth = 440.dp
    val art = 160.dp
    /** The art's room, a scene or a picture with its button, so every step's title is in the same place. */
    val artSlot = 160.dp
    val artGap = 24.dp
    val gap = 16.dp
    val rowRadius = 20.dp
    val rowPadding = 16.dp
    val rowGap = 10.dp
    /** A raised step's scene ([CloudFrame]'s raised): smaller, so more of its list shows. */
    val raisedArt = 128.dp
    /** A raised step's scene under the bar. */
    val raisedLead = 8.dp
    /** The bar the frame's back and ✕ sit in: Material's small top app bar. */
    val barHeight = 64.dp
    /** The most of a raised step's room its header keeps still; a taller one (large text) scrolls with the list. */
    const val RAISED_HEADER_SHARE = 0.6f
    /**
     * With the keyboard up, the least room a raised step's list keeps under
     * a still header (iOS's raisedListRoom); with less (a small phone) the
     * header scrolls with the list, so a field in it stays in sight.
     */
    val raisedListRoom = 160.dp
    /** Between the primary and a ghost secondary ([CloudFrame]'s `ghostSecondary`): iOS's gap between two pills. */
    val pillGap = 12.dp
    /** How far a pinned screen's words fade at an edge they scroll past. */
    val edgeFade = 32.dp
    /**
     * A step that scrolls whole ([CloudFrame]'s scrollsHeader) fades under its
     * actions, as iOS's (CloudStageLayout.footFade): whole down to
     * [FOOT_FADE_REACH] of the way up from the screen's foot to the primary's
     * middle, then along home's dock's curve, [FOOT_FADE_PEAK] of it gone at
     * the foot (Kirill, 2026-12-15).
     */
    const val FOOT_FADE_PEAK = 0.9f
    const val FOOT_FADE_REACH = 1.8f
    const val FOOT_FADE_CURVE = 1.67
    const val FOOT_FADE_STEPS = 24
    /**
     * The gradient's frames a second under a list of see-through rows (the
     * AI and Tools steps, iOS's 30): it moves slowly, and every frame it
     * draws composites the rows and the faded edges over it again.
     */
    const val LIST_SKY_RATE = 30
    val fieldRadius = 16.dp
    val fieldMinHeight = 56.dp
    val spinner = 28.dp
    /** Over the welcome's button, its note. */
    val noteGap = 12.dp
    /** The welcome's slides hold longer than the first screen's: their lines run two or three (iOS's 12 s). */
    const val ADVANCE_MILLIS = 12_000L
    /** An invite's note: room for three lines in its pill, kept whether or not it says anything. */
    val inviteNote = 70.dp
    /** An invite's server picture, in the scene's place. */
    val inviteServerAvatar = 112.dp
    /** Who sent an invite, beside "<name> invited you". */
    val inviterAvatar = 28.dp
    /** One step's content giving way to the next's, in place. */
    const val SWAP_MILLIS = 150
    /** A status line's room under a field, kept whether or not it says anything: a two-line [NotePill]. */
    val statusRoom = 52.dp

    /** A [CloudFrame] `spread` step's [top] under the bar's room. */
    val spreadLead = 8.dp
    /** Under a [CloudFrame] step's end, over the keyboard. */
    val overKeyboard = 16.dp
    /** [CloudFrame]'s `after`: under the content where there is room. */
    val afterGap = 28.dp
    /** [CloudFrame]'s `after`: the least it keeps over the actions. */
    val afterActionsGap = 24.dp

    /** [CloudFrame]'s footnote, under the actions. */
    val footnoteGap = 12.dp
    val footnote = happyTextStyle(fontSize = 15, lineHeight = 20)

    /** Cards and fields: the theme's surface, a little see-through so the gradient reads behind them. */
    const val SURFACE_ALPHA = 0.92f
}

/**
 * Happy Cloud's frame: the first screen's Grain Gradient behind the
 * system bars, a clear bar with back, then one centred column: [art] (a
 * scene) over a large [title] (onboarding's 28/34) and its [body], then
 * [content], and at the bottom one [primary] action, as wide as its label
 * (at least 280), with an optional quiet [secondary] under it and a
 * quieter [tertiary] under that. It keeps clear of the keyboard and scrolls
 * when it outgrows the window. The scene and the picture in [top] never
 * leave with the keyboard: they go up with the title and the words, so
 * nothing jumps as it comes or goes (Kirill, 2026-12-15). With pinned
 * actions on a form, the field and its status stay at the bottom of the
 * scroll as the keyboard rises, in the same layout pass as the actions.
 *
 * What didn't work is never in the column: [notice] is a [Toast] over the
 * top of the screen, which takes no room, so the column is where it is
 * with nothing said.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CloudFrame(
    title: String,
    /** Null omits Back. Other bar actions can still be shown. */
    onBack: (() -> Unit)?,
    body: String? = null,
    /** [body] with parts set apart (a name in bold); takes [body]'s place. */
    richBody: AnnotatedString? = null,
    /** [body] with blocks of its own (the agent's Markdown), drawn in the body's colour; takes [body]'s place. */
    markdownBody: (@Composable (Color) -> Unit)? = null,
    @RawRes art: Int? = null,
    /** Every press on [art], with its time: the welcome counts them. */
    onArtPress: ((Long) -> Unit)? = null,
    primary: CloudAction? = null,
    secondary: CloudAction? = null,
    /** Under [secondary], as quiet: the way back out of this step (Change email). */
    tertiary: CloudAction? = null,
    /** Under the actions, a quiet line that is no target: what the action means (the address written to). */
    footnote: AnnotatedString? = null,
    /** Straight over [primary], as quiet as [footnote]: a line that leads into the action. */
    lead: String? = null,
    /** Said over the top of the screen, until it is closed or the person acts again. */
    notice: CloudNotice? = null,
    /** The bar's ⋮: what is done rarely, out of the way of the one action. */
    menu: List<CloudAction> = emptyList(),
    /** The bar's end whole, in [menu]'s place: controls of its own beside the ⋮. */
    barEnd: (@Composable RowScope.(Color) -> Unit)? = null,
    /** A round ✕ in place of Back, for a step whose only navigation is to close it. */
    leadingClose: CloudAction? = null,
    /** Over the title in [art]'s place: a picture to choose, or one to show (the Chief of Staff's intro). */
    top: (@Composable () -> Unit)? = null,
    /**
     * [top] and the title where the Happy Cloud welcome has its art and
     * title ([WelcomeSlidesLead]), whatever the step says under them, and
     * the words under them rather than centred, the actions where they
     * always are. With the keyboard up, just under the bar. Not with [pinActions].
     */
    spread: Boolean = false,
    columnMaxWidth: Dp = CloudSpec.columnMaxWidth,
    /** The lines [body] keeps room for, so a shorter one moves nothing: two, as desktop's. */
    bodyMinLines: Int = 2,
    /** The body's alignment: centred, or [TextAlign.Start] for words read as prose (the waitlist's letter). The title is always centred, as every step's. */
    textAlign: TextAlign = TextAlign.Center,
    /**
     * The secondary a surface pill, and its room kept without one: a
     * screen whose states swap in place. Widths follow every step's rule.
     */
    steadyButtons: Boolean = false,
    /** The actions held at the bottom, the words scrolling above them: a step whose words may outgrow the screen (large text). */
    pinActions: Boolean = false,
    /**
     * [secondary] a pill as easy to hit as [primary] ([RoundButtonDisplay.Ghost],
     * [CloudSpec.pillGap] under it) rather than a quiet line: Skip for now
     * where it sits over the keyboard or is a step's other way on.
     */
    ghostSecondary: Boolean = false,
    /** Without [primary], its room is kept: a step whose action comes and goes in place. */
    keepsPrimaryRoom: Boolean = false,
    /** Without [secondary], its room is kept: a step whose states swap in place, so [primary] stays where it was pressed. */
    keepsSecondaryRoom: Boolean = false,
    /**
     * Under [content], in the room over the actions: [CloudSpec.afterGap]
     * under it where the room allows, rising toward it on a short screen to
     * stay [CloudSpec.afterActionsGap] over the actions. Its least room is
     * kept in the column, so the actions never move for it. Not with [pinActions].
     */
    after: (@Composable () -> Unit)? = null,
    /**
     * With [pinActions], onboarding's steps: the scene ([CloudSpec.raisedArt])
     * [CloudSpec.raisedLead] under the bar, the title and body at their gaps,
     * and [content] right under the body, scrolling alone between it and the
     * actions and fading at both. Never under the bar, which stays. With the
     * keyboard up the actions ride [CloudSpec.overKeyboard] over it, and where
     * that leaves the list less than [CloudSpec.raisedListRoom] the header
     * scrolls with it.
     */
    raised: Boolean = false,
    /**
     * With [raised], the scene, title and body scroll with [content] from the
     * start, so the whole step scrolls, and to the screen's edges: under the
     * bar, header or clear, and under the actions, which stay and float over
     * it, fading at the foot from a little over the actions down
     * ([footFade]; Kirill, 2026-12-15). At its end the content rests
     * [StartGallerySpec.margin] over the actions.
     */
    scrollsHeader: Boolean = false,
    /** With [raised], the header scrolls with [content] wherever that has less than [CloudSpec.raisedListRoom], not only over the keyboard. */
    yieldsHeader: Boolean = false,
    /** The most frames a second the gradient moves at ([GrainGradient]'s maxRate): a step whose list is composited over it on each one. */
    skyRate: Int? = null,
    content: @Composable ColumnScope.() -> Unit = {},
) {
    // Every Happy Cloud step holds a phone upright, as iOS's do.
    PortraitOnPhone()
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    // The step's one scroll, whichever way it is laid out: the gradient holds still while it moves (iOS's).
    val scroll = rememberScrollState()
    // Under onboarding's header, its room; else the floating controls' row.
    val barRoom = if (LocalOnboardingHeader.current != null) CloudSpec.barHeight else StartSpec.controlsPadding + StartSpec.control
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize(),
            maxRate = skyRate,
            held = { scroll.isScrollInProgress },
        )
        val actions: @Composable ColumnScope.() -> Unit = {
            // Every step's one width rule (the welcome's): at least connectMinWidth, wider for longer words.
            val buttonWidth = Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max)
            if (lead != null) {
                // Over the action and growing upward: the action stays where it is.
                Text(
                    lead,
                    style = CloudSpec.footnote,
                    color = text.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = CloudSpec.sidePadding).widthIn(max = columnMaxWidth).fillMaxWidth().testTag(CloudTags.LEAD),
                )
                Spacer(Modifier.height(CloudSpec.footnoteGap))
            }
            if (primary != null) {
                RoundButton(
                    title = primary.title,
                    onClick = primary.onClick,
                    enabled = primary.enabled,
                    loading = primary.loading,
                    // A ghost primary in the dark is the filled one's light pill (Kirill): the dark surface vanished on the
                    // dark cards. In the light it stands opaque on the whole surface, so a step scrolling under it never shows through.
                    display = when {
                        primary.rainbow -> RoundButtonDisplay.Rainbow
                        primary.ghost && !HappyTheme.colors.dark -> RoundButtonDisplay.Ghost
                        else -> RoundButtonDisplay.Default
                    },
                    modifier = buttonWidth.testTag(CloudTags.PRIMARY)
                        .then(if (primary.ghost && !HappyTheme.colors.dark) Modifier.clip(RoundedCornerShape(percent = 50)).background(HappyTheme.colors.surface) else Modifier),
                )
            } else if (keepsPrimaryRoom) {
                Spacer(Modifier.height(RoundButtonSize.Large.height))
            }
            if (secondary != null || steadyButtons) {
                Spacer(Modifier.height(if (ghostSecondary) CloudSpec.pillGap else 8.dp))
                RoundButton(
                    title = secondary?.title ?: "",
                    onClick = secondary?.onClick ?: {},
                    enabled = secondary?.enabled ?: false,
                    display = if (ghostSecondary) RoundButtonDisplay.Ghost else RoundButtonDisplay.Inverted,
                    // A pill of its own, as the cards are: never a bare line of text.
                    modifier = (if (secondary != null) buttonWidth.testTag(secondary.tag ?: CloudTags.SECONDARY) else buttonWidth.alpha(0f).clearAndSetSemantics {})
                        .then(if (steadyButtons) Modifier.clip(RoundedCornerShape(percent = 50)).background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)) else Modifier),
                )
            } else if (keepsSecondaryRoom) {
                Spacer(Modifier.height(8.dp + RoundButtonSize.Large.height))
            }
            if (tertiary != null) {
                // Straight under the secondary: two quiet lines, each a target of its own.
                RoundButton(
                    title = tertiary.title,
                    onClick = tertiary.onClick,
                    enabled = tertiary.enabled,
                    display = RoundButtonDisplay.Inverted,
                    modifier = buttonWidth.testTag(CloudTags.TERTIARY),
                )
            }
            if (footnote != null) {
                Spacer(Modifier.height(CloudSpec.footnoteGap))
                Text(
                    footnote,
                    style = CloudSpec.footnote,
                    color = text.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = CloudSpec.sidePadding).widthIn(max = columnMaxWidth).fillMaxWidth().testTag(CloudTags.FOOTNOTE),
                )
            }
        }
        val column = Modifier.padding(horizontal = CloudSpec.sidePadding).widthIn(max = columnMaxWidth).fillMaxWidth()
        // [deck]: placed as the welcome's slides are ([WelcomeSlidesLead]), [top] in its art's square.
        val header: @Composable ColumnScope.(WelcomeDeck?) -> Unit = { deck ->
            // The keyboard up, the scene stays: it goes up with the title, the step scrolling where it must.
            if (art != null) {
                var plays by rememberSaveable { mutableIntStateOf(1) }
                Box(Modifier.height(if (raised) CloudSpec.raisedArt else CloudSpec.artSlot).testTag(CloudTags.ART), contentAlignment = Alignment.TopCenter) {
                    SceneAnimation(
                        art,
                        plays,
                        { plays = it + 1 },
                        // Watched before the replay's own click sees it, and never consumed: the scene still replays, and nothing new is announced.
                        modifier = if (onArtPress == null) Modifier else Modifier.pointerInput(onArtPress) {
                            awaitEachGesture { onArtPress(awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).uptimeMillis) }
                        },
                        size = if (raised) CloudSpec.raisedArt else CloudSpec.art,
                    )
                }
                Spacer(Modifier.height(CloudSpec.artGap - CloudSpec.gap))
            }
            // The keyboard up, the picture stays too, as the scene does.
            if (top != null) {
                if (deck != null) {
                    // The welcome's art square, the gap under it the welcome's: its title where the welcome's is.
                    Box(Modifier.padding(bottom = deck.artGap - CloudSpec.gap).size(deck.art), contentAlignment = Alignment.Center) { top() }
                } else {
                    // A raised step's picture takes its scene's room.
                    val slot = when { spread -> 0.dp; raised -> CloudSpec.raisedArt; else -> CloudSpec.artSlot }
                    Box(Modifier.heightIn(min = slot), contentAlignment = Alignment.TopCenter) { top() }
                    if (!spread) Spacer(Modifier.height(CloudSpec.artGap - CloudSpec.gap))
                }
            }
            Text(
                title,
                style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
                color = text,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().semantics { heading() }.testTag(CloudTags.TITLE),
            )
            val shownBody = richBody ?: body?.let(::AnnotatedString)
            if (markdownBody != null) {
                markdownBody(text.copy(alpha = StartSpec.SECONDARY_ALPHA))
            } else if (shownBody != null) {
                Text(
                    shownBody,
                    style = StartGallerySpec.body.copy(lineBreak = LineBreak.Paragraph),
                    color = text.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = textAlign,
                    minLines = bodyMinLines,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        val words: @Composable ColumnScope.(WelcomeDeck?) -> Unit = { deck ->
            // Pinned, the bar's room is kept outside the scroll ([pinActions]); spread, the welcome's room over its slides.
            if (deck != null) {
                WelcomeSlidesLead(deck, text)
            } else {
                Spacer(Modifier.height(if (pinActions) StartGallerySpec.margin else barRoom + if (spread) CloudSpec.spreadLead else StartGallerySpec.margin))
            }
            if (!spread) Spacer(Modifier.weight(1f))
            Column(
                column,
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(CloudSpec.gap),
            ) {
                header(deck)
                content()
                if (after != null) AfterRoom(after)
            }
            if (after != null) After(after, column.weight(1f)) else Spacer(Modifier.weight(1f))
        }
        val safe = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        val keyboard = WindowInsets.ime
        val insets = safe.union(keyboard)
        // The window already excludes the taller inset. Keep the actions 48 above the safe
        // edge or 16 above the keyboard, whichever puts them higher. IME visibility can
        // flip before or after its last animation frame and must never move the column.
        val overlap = with(LocalDensity.current) {
            (keyboard.getBottom(this) - safe.getBottom(this)).coerceAtLeast(0).toDp()
        }
        val ime = overlap > 0.dp
        val end = maxOf(CloudSpec.overKeyboard, StartSpec.bottomPadding - overlap)
        if (pinActions && raised && scrollsHeader) {
            // The whole step scrolls, to the screen's edges (Kirill): under the bar, header or clear, and the system's
            // own, and under the actions, which float over it, fading at the foot as iOS's. Nothing is cut short of an
            // edge. At rest the header is where every raised step's is; at its end the content stops the usual margin over the actions.
            var actionsHeight by remember { mutableIntStateOf(0) }
            var scrollTop by remember { mutableFloatStateOf(0f) }
            var actionsTop by remember { mutableFloatStateOf(Float.POSITIVE_INFINITY) }
            val primaryMiddle = with(LocalDensity.current) { RoundButtonSize.Large.height.toPx() / 2 }
            Column(
                Modifier
                    .fillMaxSize()
                    .onGloballyPositioned { scrollTop = it.positionInRoot().y }
                    .footFade { actionsTop - scrollTop + primaryMiddle }
                    .verticalScroll(scroll)
                    .windowInsetsPadding(insets)
                    .padding(
                        top = CloudSpec.barHeight + CloudSpec.raisedLead,
                        bottom = StartGallerySpec.margin + with(LocalDensity.current) { actionsHeight.toDp() } + end,
                    ),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Column(column, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(CloudSpec.gap)) { header(null) }
                Spacer(Modifier.height(CloudSpec.gap))
                Column(column, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(CloudSpec.gap), content = content)
            }
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .windowInsetsPadding(insets.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal))
                    .padding(bottom = end)
                    .onSizeChanged { actionsHeight = it.height }
                    .onGloballyPositioned { actionsTop = it.positionInRoot().y },
                horizontalAlignment = Alignment.CenterHorizontally,
                content = actions,
            )
        } else BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(insets)) {
            // Under onboarding's header the scroll stops at it; under a clear bar it goes on under the bar (Kirill,
            // 2026-12-15), the bar's room the scroll's own.
            val pastBar = !LocalHeaderOver.current
            val viewport = maxHeight
            val window = maxWidth
            val viewportPx = constraints.maxHeight
            if (pinActions && raised) {
                var headerHeight by remember { mutableIntStateOf(0) }
                var actionsHeight by remember { mutableIntStateOf(0) }
                val room = viewport - CloudSpec.barHeight - CloudSpec.raisedLead - StartSpec.bottomPadding - RoundButtonSize.Large.height
                // The list's room under the header held still, whether or not it is now: so it never flips back and forth.
                val listRoom = with(LocalDensity.current) {
                    viewport - CloudSpec.barHeight - CloudSpec.raisedLead - headerHeight.toDp() - CloudSpec.gap - StartGallerySpec.margin - actionsHeight.toDp() - end
                }
                val headerScrolls = scrollsHeader || with(LocalDensity.current) { headerHeight.toDp() } > room * CloudSpec.RAISED_HEADER_SHARE ||
                    // A small phone's keyboard leaves the list no room under a still header: it scrolls with the list, and a
                    // field in it comes into sight over the actions once, as the keyboard settles ([clearOfFades]).
                    (ime || yieldsHeader) && listRoom < CloudSpec.raisedListRoom
                val raisedHeader: @Composable (Modifier) -> Unit = { modifier ->
                    Column(
                        column.then(modifier).onSizeChanged { headerHeight = it.height },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(CloudSpec.gap),
                    ) { header(null) }
                }
                Column(
                    Modifier.fillMaxSize().padding(top = if (pastBar) 0.dp else CloudSpec.barHeight, bottom = end),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (!headerScrolls) raisedHeader(Modifier.padding(top = CloudSpec.raisedLead + if (pastBar) CloudSpec.barHeight else 0.dp))
                    Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().fadedEdges(scroll)) {
                        Column(
                            Modifier.fillMaxWidth().verticalScroll(scroll)
                                .padding(top = if (headerScrolls) CloudSpec.raisedLead + if (pastBar) CloudSpec.barHeight else 0.dp else CloudSpec.gap),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            // Larger than its share (large text), the header goes with the list, fading before the bar.
                            if (headerScrolls) {
                                raisedHeader(Modifier)
                                Spacer(Modifier.height(CloudSpec.gap))
                            }
                            Column(column, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(CloudSpec.gap), content = content)
                        }
                    }
                    Spacer(Modifier.height(StartGallerySpec.margin))
                    Column(Modifier.onSizeChanged { actionsHeight = it.height }, horizontalAlignment = Alignment.CenterHorizontally, content = actions)
                }
            } else if (pinActions) {
                // The actions stay at the bottom; the words scroll between them and onboarding's header, or on under a clear bar.
                Column(
                    Modifier.fillMaxSize().padding(top = if (pastBar) 0.dp else barRoom, bottom = StartSpec.bottomPadding),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    // A short screen can still have a scroll range with the IME down. Clear any
                    // previous drag at the first keyboard inset, then leave new drags alone.
                    LaunchedEffect(ime) { if (ime && scroll.value != 0) scroll.scrollTo(0) }
                    // Create server and Profile end with the name and its status. Keep that end at
                    // scroll position zero: each IME inset lays out the whole block in place, centred
                    // while it fits and moving up with the actions when it overflows. A drag still
                    // scrolls back to the picture, and the range shrinks again as the IME closes.
                    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().clipToBounds().fadedEdges(scroll, reverse = true)) {
                        val room = maxHeight
                        Column(
                            Modifier.fillMaxWidth().verticalScroll(scroll, reverseScrolling = true).heightIn(min = room),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            if (pastBar) Spacer(Modifier.height(barRoom))
                            words(null)
                        }
                    }
                    Spacer(Modifier.height(StartGallerySpec.margin))
                    actions()
                }
            } else {
                // The step scrolled to its end as the keyboard comes up, as iOS's steps: the last action, and
                // what is under it, rest over the keyboard, the field above them and the art and title going
                // up with them, all in the one scroll. It follows the keyboard up and the step as it changes,
                // until a finger scrolls; the next keyboard starts over.
                LaunchedEffect(ime) {
                    if (!ime) return@LaunchedEffect
                    coroutineScope {
                        // The room shrinks as the keyboard comes up: the end goes up with it.
                        val follow = launch { snapshotFlow { scroll.maxValue }.collect { scroll.scrollTo(it) } }
                        // A finger's scroll is left alone.
                        scroll.interactionSource.interactions.first { it is DragInteraction.Start }
                        follow.cancel()
                    }
                }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(scroll)
                        .heightIn(min = viewport)
                        .padding(bottom = end),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    // Spread with the keyboard down: the art and title where the welcome has its own, whatever the state.
                    val deck = if (spread && !ime) {
                        WelcomeDeck(StartGallerySpec.artFor(window, viewport), viewport < StartGallerySpec.compactHeight, viewportPx)
                    } else null
                    words(deck)
                    Spacer(Modifier.height(StartGallerySpec.margin))
                    Column(horizontalAlignment = Alignment.CenterHorizontally, content = actions)
                }
            }
        }
        // One bar for every Happy Cloud step, Your servers' (iOS's): back in a round glass control, and at the end
        // one glass capsule for ⋮, over the gradient.
        CloudStepBar(
            ink = text,
            onBack = onBack,
            leadingClose = leadingClose,
            end = barEnd ?: if (menu.isEmpty()) null else {
                { ink -> CloudBarMenu(menu, ink) }
            },
        )
        // The walk draws its own bar over this frame. Keep its controls and the toast's close reachable.
        val toastInset = if (LocalOnboardingHeader.current != null) barRoom else 0.dp
        Toast(notice?.text, notice?.onClose ?: {}, Modifier.padding(top = toastInset), tone = notice?.tone ?: ToastTone.Warning)
    }
}

/** [CloudFrame]'s `after` measured and never placed: the least room it needs in the column, its gap over the actions with it. */
@Composable
private fun AfterRoom(after: @Composable () -> Unit) {
    Layout({ Box(Modifier.clearAndSetSemantics { hideFromAccessibility() }) { after() } }, Modifier.fillMaxWidth()) { measurables, constraints ->
        val height = measurables.single().measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)).height
        layout(constraints.maxWidth, height + (CloudSpec.afterActionsGap - StartGallerySpec.margin).roundToPx()) {}
    }
}

/**
 * [CloudFrame]'s `after` in the room left over the actions ([modifier]
 * weighs it), drawn up over its kept room ([AfterRoom]): its top
 * [CloudSpec.afterGap] under the content where that fits, else as low as
 * keeps it [CloudSpec.afterActionsGap] over the actions.
 */
@Composable
private fun After(after: @Composable () -> Unit, modifier: Modifier) {
    Layout(after, modifier) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)) }
        val height = placeables.maxOfOrNull { it.height } ?: 0
        val kept = height + (CloudSpec.afterActionsGap - StartGallerySpec.margin).roundToPx()
        // The kept room starts the column's gap under the content: from there, the rest of afterGap, or less on a short screen.
        val top = -kept + minOf((CloudSpec.afterGap - CloudSpec.gap).roundToPx(), constraints.maxHeight)
        layout(constraints.maxWidth, constraints.maxHeight) { placeables.forEach { it.place(0, top) } }
    }
}

/**
 * What a Happy Cloud step says over its top ([Toast]): what the person did
 * that didn't work and can be tried again, in [text]; [onClose] is its
 * close button. A [ToastTone.Notice] only says that something happened.
 */
internal class CloudNotice(val text: String, val onClose: () -> Unit, val tone: ToastTone = ToastTone.Warning)

/**
 * Where the words go on past an edge of their scroll, they fade out there rather than being cut. [bottomInset]: what
 * stands over the box's foot (the onboarding chat's field), in px: the words fade out over it, and nothing shows under it.
 */
internal fun Modifier.fadedEdges(scroll: ScrollState, reverse: Boolean = false, bottomInset: () -> Float = { 0f }): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val fade = CloudSpec.edgeFade.toPx().coerceAtMost(size.height / 3)
        val fadeTop = if (reverse) scroll.canScrollForward else scroll.canScrollBackward
        val fadeBottom = if (reverse) scroll.canScrollBackward else scroll.canScrollForward
        val foot = (size.height - bottomInset()).coerceIn(0f, size.height)
        if (fadeTop) {
            drawRect(Brush.verticalGradient(0f to Color.Transparent, 1f to Color.Black, startY = 0f, endY = fade), size = Size(size.width, fade), blendMode = BlendMode.DstIn)
        }
        if (fadeBottom) {
            drawRect(
                Brush.verticalGradient(0f to Color.Black, 1f to Color.Transparent, startY = foot - fade, endY = foot),
                topLeft = Offset(0f, foot - fade),
                size = Size(size.width, fade),
                blendMode = BlendMode.DstIn,
            )
        }
        if (foot < size.height) drawRect(Color.Transparent, topLeft = Offset(0f, foot), size = Size(size.width, size.height - foot), blendMode = BlendMode.Clear)
    }

/**
 * What scrolls whole fades under the actions ([CloudSpec.FOOT_FADE_PEAK]):
 * [from] is the primary's middle down the viewport, in px. With nothing
 * under it, nothing fades.
 */
private fun Modifier.footFade(from: () -> Float): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val height = size.height
        val middle = from()
        if (height <= 0f || middle >= height) return@drawWithContent
        val top = (height - (height - middle.coerceAtLeast(0f)) * CloudSpec.FOOT_FADE_REACH).coerceAtLeast(0f)
        val stops = Array(CloudSpec.FOOT_FADE_STEPS + 1) { step ->
            val t = step.toFloat() / CloudSpec.FOOT_FADE_STEPS
            t to Color.Black.copy(alpha = 1f - CloudSpec.FOOT_FADE_PEAK * t.toDouble().pow(CloudSpec.FOOT_FADE_CURVE).toFloat())
        }
        drawRect(
            Brush.verticalGradient(*stops, startY = top, endY = height),
            topLeft = Offset(0f, top),
            size = Size(size.width, height - top),
            blendMode = BlendMode.DstIn,
        )
    }

/**
 * A field focused with the keyboard up is scrolled clear of a pinned
 * screen's faded edges ([fadedEdges]), not only just into view, once the
 * keyboard has settled; with the line it keeps under it ([below]) in view too.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Modifier.clearOfFades(below: Dp?): Modifier {
    if (below == null) return this
    val requester = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    var height by remember { mutableIntStateOf(0) }
    val ime = WindowInsets.isImeVisible
    val margin = with(LocalDensity.current) { CloudSpec.edgeFade.toPx() }
    val under = with(LocalDensity.current) { (below + if (below > 0.dp) CloudSpec.gap else 0.dp).toPx() }
    LaunchedEffect(focused, ime) {
        if (!focused || !ime) return@LaunchedEffect
        delay(IME_SETTLE)
        requester.bringIntoView(Rect(0f, -margin, 1f, height + under + margin))
    }
    return bringIntoViewRequester(requester).onSizeChanged { height = it.height }.onFocusChanged { focused = it.hasFocus }
}

/** About how long the keyboard takes to come up. */
private const val IME_SETTLE = 350L

/** One of a screen's actions: the primary at the bottom, or the quiet one under it. */
internal class CloudAction(
    val title: String,
    onClick: () -> Unit,
    val enabled: Boolean = true,
    val loading: Boolean = false,
    val tag: String? = null,
    /** In the ⋮ ([CloudFrame]'s menu): its glyph, Sign out's when none. */
    val icon: Ionicon? = null,
    /**
     * As [CloudFrame]'s primary, a ghost pill in its place and width
     * ([RoundButtonDisplay.Ghost], iOS's glass), for an action that only
     * passes the step by (Skip). As the primary it is opaque, on the whole
     * surface, as the filled one is: a step may scroll under it.
     */
    val ghost: Boolean = false,
    /**
     * As [CloudFrame]'s primary, desktop's rainbow pill
     * ([RoundButtonDisplay.Rainbow]): Continue on your computer's Scan QR
     * code, matching the button the computer shows its code under.
     */
    val rainbow: Boolean = false,
    /** `control_used`'s name for it ([com.slopus.happy.analytics.Analytics.control]); null records nothing. */
    val control: com.slopus.happy.analytics.Control? = null,
) {
    val onClick: () -> Unit = if (control == null) onClick else ({
        com.slopus.happy.analytics.Analytics.control(control)
        onClick()
    })
}

@Composable
internal fun Spinner() {
    val dark = HappyTheme.colors.dark
    CircularProgressIndicator(color = if (dark) StartSpec.darkText else StartSpec.lightText, strokeWidth = 2.5.dp, modifier = Modifier.size(CloudSpec.spinner))
}

/** Where opening one of the account's servers from its list stands: on its row's button. */
enum class CloudJoin { Joining }

/**
 * Happy Cloud introducing itself, as the first screen introduces Happy:
 * desktop's CLOUD_SLIDES (CloudConnectScreen.tsx), its art and its words,
 * with iOS's Built for teams (👾) second.
 */
val CloudSlides = listOf(
    StartSlide(StartSlide.Art.Cloud, R.string.cloud_title, R.string.cloud_slide_cloud_body),
    StartSlide(StartSlide.Art.Scene(R.raw.state_alien_monster), R.string.cloud_slide_teams_title, R.string.cloud_slide_teams_body),
    StartSlide(StartSlide.Art.Scene(R.raw.state_robot), R.string.cloud_slide_scale_title, R.string.cloud_slide_scale_body),
    StartSlide(StartSlide.Art.Scene(R.raw.state_closed_lock), R.string.cloud_slide_permissions_title, R.string.cloud_slide_permissions_body),
    StartSlide(StartSlide.Art.Scene(R.raw.state_sparkles), R.string.cloud_slide_yours_title, R.string.cloud_slide_yours_body),
    StartSlide(StartSlide.Art.Scene(R.raw.state_open_hands), R.string.cloud_slide_source_title, R.string.cloud_slide_source_body),
)

/**
 * Happy Cloud, desktop's steps (CloudConnectScreen.tsx). Signed out, or
 * signing in: the welcome, with Sign in with GitHub in it ([CloudWelcome]),
 * and the last sign-in's label ([remembered]) on it.
 *
 * Signed in: Your servers ([YourServers]). An account with no server
 * never sees it empty: Create your server comes in its place
 * ([createFirstServer]).
 */
@Composable
fun CloudScreen(
    state: CloudAccountState,
    servers: List<CloudServer>?,
    failure: CloudException.Reason?,
    /** Servers on the phone already, by origin: Joined. */
    here: Set<String>,
    /** Servers joined from this list, or being joined, by id. */
    joins: Map<String, CloudJoin>,
    /** A server picture's bytes, fetched with the account token. */
    image: suspend (String) -> ByteArray?,
    /** Sign in with Apple or GitHub, in the app. */
    onOpenBrowser: (CloudProvider) -> Unit,
    /** Continue with Google: Google's own sheet, on the phone. */
    onSignInWithGoogle: () -> Unit,
    /** Continue with email: its address, then the code mailed to it ([CloudEmailScreen]). */
    onEmail: () -> Unit,
    /** A test account's sign-in, for the welcome's hidden form. */
    signInWithPassword: suspend (login: String, password: String) -> PasswordSignIn,
    onReload: () -> Unit,
    onJoinServer: (CloudServer) -> Unit,
    onSignOut: () -> Unit,
    /** Create your own: Create your server over the list. */
    onCreate: () -> Unit,
    onBack: () -> Unit,
    /** Open: a server already in this app, signed in to again as this account. */
    onOpenServer: (CloudServer) -> Unit = {},
    /** The last sign-in's label on this phone, for the welcome's "Last used" ([com.slopus.happy.connection.CloudLastSignIn]). */
    remembered: CloudLastSignIn.Label? = null,
    /** Who is signed in (`GET /v1/me`), over the ⋮'s items; none until it is read. */
    email: String? = null,
) {
    when (state) {
        // Signed out, waiting for the Auth Tab, finishing, or why it failed: all the welcome, the one pressed spinning while it's out.
        is CloudAccountState.SignedOut, CloudAccountState.InBrowser, CloudAccountState.Finishing, is CloudAccountState.Failed ->
            CloudWelcome(state, onOpenBrowser, onSignInWithGoogle, onEmail, signInWithPassword, onBack, remembered)
        CloudAccountState.SignedIn -> YourServers(
            servers, failure, here, joins, image, email,
            onOpenServer, onJoinServer, onSignOut, onCreate, onReload,
        )
    }
}

/**
 * Your servers' measures, iOS's (CloudStageLayout's compact header,
 * CloudServerRowLayout): no art; the title 8 under the bar and its line 6
 * under it; the list 12 under that, scrolling alone down to 16 over the
 * bottom inset (16 at least).
 */
object CloudServersSpec {
    val barHeight = 64.dp
    /** The bar's back circle and its + ⋮ capsule, in from the edges. */
    val barInset = 16.dp
    val barControl = 44.dp
    val barIcon = 22.dp
    val titleTop = 8.dp
    val titleGap = 6.dp
    val listTop = 12.dp
    val rowGap = 8.dp
    /** Where the list stops over the bottom, scrolled to its end. */
    val listEnd = 24.dp
    /** The list fades in over this under the line, and out from [fadeOutStart] to [fadeOutEnd] over the actions. */
    val fadeIn = 12.dp
    val fadeOutStart = 44.dp
    val fadeOutEnd = 12.dp
    val bottom = 16.dp
    val loading = 44.dp
    val rowHeight = 76.dp
    val rowRadius = 22.dp
    val rowPadding = 14.dp
    val rowPicture = 48.dp
    val rowTextGap = 12.dp
    /** A row's end: the chevron's slot, the larger spinner centred on it once the row has been opening [SPINNER_DELAY]. */
    val rowTrailing = 16.dp
    val rowChevron = 14.dp
    val rowSpinner = 20.dp
    /** iOS's (CloudServerRow.spinnerDelay): a quicker open keeps its chevron throughout. */
    const val SPINNER_DELAY = 350L
    const val CHEVRON_ALPHA = 0.6f
    /** The other rows while one opens. */
    const val DISABLED_ROW_ALPHA = 0.5f
    /**
     * The rows and the bar's controls: iOS's thin material and glass, the
     * theme's surface see-through, as Android draws no blur of what is behind.
     */
    const val ROW_ALPHA = 0.6f
    const val BAR_ALPHA = 0.72f
    const val DISABLED_ICON_ALPHA = 0.38f
    val body = happyTextStyle(fontSize = 17, lineHeight = 24)
    val name = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val handle = happyTextStyle(fontSize = 15, lineHeight = 20)
}

/**
 * Your servers, iOS's (CloudServersViewController; Steve's): on the first
 * screen's gradient, the bar's back circle and, at its end, one capsule of
 * + (Create server, [onCreate]) and ⋮ ("Signed in as" [email] over Use
 * another account, which signs out, and Get help). Under the bar the title
 * and one line, then one list of the account's servers, those already in
 * this app first, no group names; each whole row is one tap all the way in
 * (a new sign-in to it as this account, joining it when it isn't on the
 * phone), its chevron a spinner once it has run a moment. Meanwhile the
 * other rows dim, back goes, and + and ⋮ wait. The list scrolls alone
 * under the line, fading at both ends. A list that didn't load says why
 * over the top, with Try again at the bottom.
 * Back signs the account out, so the welcome can use another.
 */
@Composable
private fun YourServers(
    servers: List<CloudServer>?,
    failure: CloudException.Reason?,
    here: Set<String>,
    joins: Map<String, CloudJoin>,
    image: suspend (String) -> ByteArray?,
    email: String?,
    onOpenServer: (CloudServer) -> Unit,
    onJoinServer: (CloudServer) -> Unit,
    onSignOut: () -> Unit,
    onCreate: () -> Unit,
    onReload: () -> Unit,
) {
    PortraitOnPhone()
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val opening = CloudJoin.Joining in joins.values
    var help by remember { mutableStateOf(false) }
    if (help) GetHelpAlert(onDismiss = { help = false })
    val column = Modifier.padding(horizontal = CloudSpec.sidePadding).widthIn(max = CloudSpec.columnMaxWidth).fillMaxWidth()
    val header = LocalOnboardingHeader.current
    Box(Modifier.fillMaxSize()) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        val insets = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        val bottomInset = insets.asPaddingValues().calculateBottomPadding()
        Column(
            Modifier.fillMaxSize().windowInsetsPadding(insets.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // Under onboarding's header, its room: the header is drawn over the step, below.
            if (header != null) Spacer(Modifier.height(CloudServersSpec.barHeight))
            else ServersBar(ink, opening, email, onBack = { if (!opening) onSignOut() }, onCreate, onSignOut, onHelp = { help = true })
            Column(column.padding(top = CloudServersSpec.titleTop), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    stringResource(R.string.cloud_servers_title),
                    style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
                    color = ink,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().semantics { heading() }.testTag(CloudTags.TITLE),
                )
                Spacer(Modifier.height(CloudServersSpec.titleGap))
                Text(
                    stringResource(R.string.cloud_servers_detail),
                    style = CloudServersSpec.body.copy(lineBreak = LineBreak.Paragraph),
                    color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().listFade()) {
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = CloudServersSpec.listTop, bottom = CloudServersSpec.listEnd),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    when {
                        failure != null -> Unit
                        servers == null -> CircularProgressIndicator(color = ink, strokeWidth = 3.dp, modifier = Modifier.size(CloudServersSpec.loading))
                        // One list, as iOS's: those needing onboarding first, then the account's private server, then those in
                        // the app already; one sign-in at a time on the phone, the others waiting for it.
                        else -> Column(column, verticalArrangement = Arrangement.spacedBy(CloudServersSpec.rowGap)) {
                            servers.sortedWith(compareBy({ !it.onboardingChatOpen }, { !it.isPrivate }, { it.origin !in here })).forEach { server ->
                                val inApp = server.origin in here
                                ServerRow(server, joins[server.id] == CloudJoin.Joining, !opening, image, ink) {
                                    if (inApp) onOpenServer(server) else onJoinServer(server)
                                }
                            }
                        }
                    }
                }
            }
            if (failure != null) RoundButton(stringResource(R.string.team_server_try_again), onReload, column.testTag(CloudTags.PRIMARY))
            Spacer(Modifier.height(maxOf(bottomInset, CloudServersSpec.bottom) + CloudServersSpec.bottom))
        }
        // Why the list didn't load, over the top until closed, moving nothing.
        var closed by remember(failure) { mutableStateOf(false) }
        header?.invoke { headerInk -> ServersBarEnd(headerInk, opening, email, onCreate, onSignOut, onHelp = { help = true }) }
        Toast(failure?.takeIf { !closed }?.let { cloudFailureMessage(it) }, { closed = true })
    }
}

/**
 * Clear down the list's top, opaque [CloudServersSpec.fadeIn] under it;
 * opaque down to [CloudServersSpec.fadeOutStart] over its foot, clear from
 * [CloudServersSpec.fadeOutEnd] over it: a row never runs into the line or
 * the actions. Held to the box, not the scroll, as iOS's mask is.
 */
private fun Modifier.listFade(): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val height = size.height
        if (height <= 0f) return@drawWithContent
        val fadeIn = CloudServersSpec.fadeIn.toPx().coerceAtMost(height)
        val outStart = (height - CloudServersSpec.fadeOutStart.toPx()).coerceIn(fadeIn, height)
        val outEnd = (height - CloudServersSpec.fadeOutEnd.toPx()).coerceIn(outStart, height)
        drawRect(
            Brush.verticalGradient(
                0f to Color.Transparent,
                fadeIn / height to Color.Black,
                outStart / height to Color.Black,
                outEnd / height to Color.Transparent,
                1f to Color.Transparent,
            ),
            blendMode = BlendMode.DstIn,
        )
    }

/**
 * Your servers' bar: back, a round control of its own, and at the end one
 * capsule of + and ⋮, the ⋮ at the edge as the welcome's is. While a server
 * opens back is gone and the other two wait.
 */
@Composable
private fun ServersBar(
    ink: Color,
    opening: Boolean,
    email: String?,
    onBack: () -> Unit,
    onCreate: () -> Unit,
    onSignOut: () -> Unit,
    onHelp: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().height(CloudServersSpec.barHeight).padding(horizontal = CloudServersSpec.barInset).testTag(HeaderTags.BAR),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!opening) {
            Box(Modifier.glass(CircleShape)) {
                BarControl(Ionicon.ArrowBack, stringResource(R.string.common_back), ink, onClick = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Back); onBack() }, modifier = Modifier.testTag(HeaderTags.LEFT))
            }
        }
        Spacer(Modifier.weight(1f))
        Row(Modifier.glass(RoundedCornerShape(percent = 50))) { ServersBarEnd(ink, opening, email, onCreate, onSignOut, onHelp) }
    }
}

/** Your servers' + and ⋮: in its own bar's capsule, or at the end of onboarding's header ([LocalOnboardingHeader]). */
@Composable
private fun ServersBarEnd(ink: Color, opening: Boolean, email: String?, onCreate: () -> Unit, onSignOut: () -> Unit, onHelp: () -> Unit) {
    BarControl(Ionicon.Add, stringResource(R.string.cloud_create_server), ink, enabled = !opening, onClick = onCreate, modifier = Modifier.testTag(CloudTags.CREATE))
    Box {
        var open by remember { mutableStateOf(false) }
        BarControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), ink, enabled = !opening, onClick = { open = true }, modifier = Modifier.testTag(CloudTags.MENU))
        HappyDropdownMenu(expanded = open && !opening, onDismissRequest = { open = false }, modifier = Modifier.widthIn(min = StartSpec.menuMinWidth)) {
            HappyMenuSection(email?.let { stringResource(R.string.cloud_signed_in_as, it) } ?: stringResource(R.string.cloud_signed_in))
            HappyMenuItem(
                label = stringResource(R.string.cloud_use_another_account),
                leading = { Icon(Ionicon.PersonAddOutline, StartSpec.menuIcon, LocalContentColor.current) },
                onClick = {
                    open = false
                    onSignOut()
                },
            )
            HappyMenuDivider()
            HappyMenuItem(
                label = stringResource(R.string.onboarding_get_help),
                leading = { Icon(Ionicon.HelpCircleOutline, StartSpec.menuIcon, LocalContentColor.current) },
                onClick = {
                    open = false
                    onHelp()
                },
            )
        }
    }
}

/**
 * Onboarding's header over a step's own bar: the walk gives its steps an
 * empty one, its own bar (the header where
 * [com.slopus.happy.ui.gates.showsOnboardingHeader] says so, else a clear
 * one) being over them all. [end] is the step's ⋮. Null, as before a
 * server exists (Connect, the pairing, Happy Cloud's sign-in, Kirill
 * 2026-12-15): the step's own bar, back or ✕ and its ⋮.
 */
val LocalOnboardingHeader = compositionLocalOf<(@Composable (end: (@Composable RowScope.(Color) -> Unit)?) -> Unit)?> { null }

/**
 * Onboarding's opaque header ([LocalOnboardingHeader]) is over the step: a
 * pinned step's scroll stops at it. Under a clear bar (no header) it goes on
 * under the bar to the system's (Kirill, 2026-12-15).
 */
val LocalHeaderOver = compositionLocalOf { false }

/**
 * A Happy Cloud step's bar: [LocalOnboardingHeader] where it is given, else
 * [CloudBar] under the status bar. Its end is [end], or, where a step has
 * nothing of its own there, the ⋮ with Get help ([GetHelpMenu]): every step
 * has one (Kirill, 2026-12-15).
 */
@Composable
internal fun CloudStepBar(ink: Color, onBack: (() -> Unit)?, leadingClose: CloudAction? = null, end: (@Composable RowScope.(Color) -> Unit)?) {
    val shown: @Composable RowScope.(Color) -> Unit = end ?: { GetHelpMenu(it) }
    val header = LocalOnboardingHeader.current
    if (header != null) return header(shown)
    Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
        CloudBar(ink = ink, onBack = onBack, leadingClose = leadingClose, end = { shown(ink) })
    }
}

/** A step not known yet: the gradient and the bar, with no words to change as it comes. */
@Composable
internal fun CloudWait(onBack: (() -> Unit)?) {
    val dark = HappyTheme.colors.dark
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        Spinner()
        Box(Modifier.align(Alignment.TopCenter)) { CloudStepBar(ink = if (dark) StartSpec.darkText else StartSpec.lightText, onBack = onBack, end = null) }
    }
}

/** A step's ⋮ holding Get help alone, its alert with it. */
@Composable
internal fun GetHelpMenu(ink: Color, beforeHelp: List<CloudAction> = emptyList()) {
    var help by remember { mutableStateOf(false) }
    if (help) GetHelpAlert(onDismiss = { help = false })
    CloudBarMenu(beforeHelp + CloudAction(stringResource(R.string.onboarding_get_help), { help = true }, icon = Ionicon.HelpCircleOutline, control = com.slopus.happy.analytics.Control.Help), ink)
}

/**
 * Every Happy Cloud step's bar (iOS's CloudStage bar): [onBack] or [leadingClose] in a round
 * glass control at the start, and at the end one glass capsule holding
 * [end]'s controls; Material's 64 tall, 16 in from the edges.
 */
@Composable
internal fun CloudBar(ink: Color, onBack: (() -> Unit)?, leadingClose: CloudAction? = null, opaque: Boolean = false, end: (@Composable RowScope.() -> Unit)?) {
    Row(
        Modifier.fillMaxWidth().height(CloudServersSpec.barHeight).padding(horizontal = CloudServersSpec.barInset).testTag(HeaderTags.BAR),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leadingClose != null || onBack != null) {
            Box(Modifier.glass(CircleShape, opaque)) {
                if (leadingClose != null) {
                    // A close of its own name records itself; an unnamed one is the generic close.
                    val close = if (leadingClose.control != null) leadingClose.onClick else ({ com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Close); leadingClose.onClick() })
                    BarControl(Ionicon.Close, leadingClose.title, ink, enabled = leadingClose.enabled, onClick = close, modifier = Modifier.testTag(leadingClose.tag ?: CloudTags.CLOSE))
                } else if (onBack != null) {
                    BarControl(Ionicon.ArrowBack, stringResource(R.string.common_back), ink, onClick = onBack, modifier = Modifier.testTag(HeaderTags.LEFT))
                }
            }
        }
        Spacer(Modifier.weight(1f))
        if (end != null) Row(Modifier.glass(RoundedCornerShape(percent = 50)), content = end)
    }
}

/** A [CloudBar]'s ⋮, opening [menu]. */
@Composable
internal fun CloudBarMenu(menu: List<CloudAction>, ink: Color) {
    Box {
        var open by remember { mutableStateOf(false) }
        BarControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), ink, onClick = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.More); open = true }, modifier = Modifier.testTag(CloudTags.MENU))
        HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.widthIn(min = StartSpec.menuMinWidth)) {
            menu.forEach { item ->
                HappyMenuItem(
                    label = item.title,
                    leading = { Icon(item.icon ?: Ionicon.LogOutOutline, StartSpec.menuIcon, LocalContentColor.current) },
                    onClick = {
                        open = false
                        item.onClick()
                    },
                )
            }
        }
    }
}

/** iOS's glass under a bar control: the theme's surface see-through, with a light edge; [opaque] where words scroll under it. */
@Composable
internal fun Modifier.glass(shape: Shape, opaque: Boolean = false): Modifier {
    val colors = HappyTheme.colors
    return clip(shape)
        .background(if (opaque) colors.surface else colors.surface.copy(alpha = CloudServersSpec.BAR_ALPHA))
        .border(hairline(), Color.White.copy(alpha = if (colors.dark) 0.12f else 0.6f), shape)
}

/** Words in the bar's capsule, 44 tall like its glyphs, greyed when not enabled. */
@Composable
internal fun BarTextControl(action: CloudAction, tint: Color) {
    Box(
        Modifier
            .heightIn(min = CloudServersSpec.barControl)
            .clickable(enabled = action.enabled, role = Role.Button, onClick = action.onClick)
            .padding(horizontal = 14.dp)
            .testTag(action.tag ?: CloudTags.BAR_ACTION),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            action.title,
            style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold),
            color = if (action.enabled) tint else tint.copy(alpha = CloudServersSpec.DISABLED_ICON_ALPHA),
            maxLines = 1,
        )
    }
}

/** A 44 round target in the bar with a 22 glyph, greyed as Material's are when not [enabled]. */
@Composable
internal fun BarControl(icon: Ionicon, description: String, tint: Color, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Box(
        modifier = modifier
            .size(CloudServersSpec.barControl)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = ripple(bounded = false, radius = CloudServersSpec.barControl / 2, color = tint),
                enabled = enabled,
                role = Role.Button,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, CloudServersSpec.barIcon, if (enabled) tint else tint.copy(alpha = CloudServersSpec.DISABLED_ICON_ALPHA), contentDescription = description)
    }
}

/** The sign-in after the intro: one still page, its logo alone. */
private val SignUpSlide = StartSlide(StartSlide.Art.Logo, R.string.start_sign_up_title, R.string.start_sign_up_body)

/**
 * Signed out: the welcome, desktop's, with the sign-in in it (Steve): Happy
 * Cloud's slides ([CloudSlides]) as the first screen's [StartGallery] on its
 * gradient, and at the bottom its four buttons as the first screen's group
 * ([CloudDeck], [CloudProviderButtons]), Google first on Android (Steve;
 * iOS keeps Apple first): Continue with Google, Sign in with Apple, Sign
 * in with GitHub, Continue with email. Apple and GitHub open that provider's sign-in in the app (Apple
 * has no native sign-in on Android); Google's is its own sheet on the
 * phone; email signs in with a code mailed to the person and no browser
 * ([CloudEmailScreen]). Over them, a note: the session ended, or why the
 * last sign-in failed.
 *
 * From the press until the attempt ends, the one pressed spins in its
 * mark's place and none of the four can be pressed: through the browser
 * ([CloudAccountState.InBrowser]), Google's sheet and the code's exchange
 * ([CloudAccountState.Finishing]). Cancelled or failed, the account is
 * signed out or failed again, and all four are back.
 *
 * The slides' art pressed [UNLOCK_TAPS] times within [UNLOCK_MILLIS]
 * reveals a test account's sign-in, login and password, for people and
 * agents testing without GitHub. Until then nothing of it is composed, so
 * nothing hints at it. The password lives only in this composition: not
 * saved with the screen, and gone once it leaves.
 */
@Composable
internal fun CloudWelcome(
    state: CloudAccountState,
    onSignIn: (CloudProvider) -> Unit,
    onSignInWithGoogle: () -> Unit,
    onEmail: () -> Unit,
    signInWithPassword: suspend (login: String, password: String) -> PasswordSignIn,
    onBack: (() -> Unit)?,
    remembered: CloudLastSignIn.Label? = null,
    /** Signed in this way and going on: it spins, and nothing else can be pressed. */
    entering: CloudLastSignIn.Method? = null,
    /** Happy Cloud's first slide alone, where its slides or the intro were already seen. */
    still: Boolean = false,
) {
    var unlocked by remember { mutableStateOf(false) }
    val presses = remember { ArrayDeque<Long>() }
    val buttons = cloudProviderButtons(state, onSignIn, onSignInWithGoogle, onEmail, remembered, entering)
    if (!unlocked) {
        val colors = HappyTheme.colors
        val note = when (state) {
            is CloudAccountState.SignedOut -> if (state.expired) stringResource(R.string.cloud_session_expired) to null else null
            // Out of reach is the network's, said of Happy Cloud and not a server address.
            is CloudAccountState.Failed -> (if (state.reason == ServerAuthException.Reason.Unreachable) networkProblem(R.string.cloud_unreachable, state.failure, cloud = true) else stringResource(failureText(state.reason))) to colors.textDestructive
            else -> null
        }
        CloudDeck(
            note = note,
            still = still,
            buttons = buttons,
            onArtPress = remember {
                { at: Long ->
                    presses.addLast(at)
                    if (presses.size > UNLOCK_TAPS) presses.removeFirst()
                    if (presses.size == UNLOCK_TAPS && at - presses.first() <= UNLOCK_MILLIS) unlocked = true
                }
            },
            onBack = onBack,
        )
        return
    }
    var login by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<PasswordSignIn?>(null) }
    val scope = rememberCoroutineScope()
    val waiting = busy || entering != null
    val canSignIn = login.isNotBlank() && password.isNotEmpty() && !waiting
    fun signIn() {
        busy = true
        outcome = null
        scope.launch {
            try {
                outcome = signInWithPassword(login.trim(), password)
            } finally {
                busy = false
            }
        }
    }
    CloudFrame(
        title = stringResource(R.string.cloud_title),
        body = stringResource(R.string.cloud_test_title),
        art = R.raw.state_closed_lock,
        primary = CloudAction(
            stringResource(R.string.cloud_test_sign_in),
            ::signIn,
            enabled = canSignIn,
            loading = waiting,
            control = com.slopus.happy.analytics.Control.SignInTestAccount,
        ),
        secondary = buttons.first { it.mark == CloudMark.GitHub }.action,
        onBack = onBack ?: { unlocked = false },
    ) {
        CloudField(login, { login = it; outcome = null }, stringResource(R.string.cloud_test_login), CloudTags.LOGIN, !busy, KeyboardType.Ascii, ImeAction.Next)
        CloudField(password, { password = it; outcome = null }, stringResource(R.string.cloud_test_password), CloudTags.PASSWORD, !busy, KeyboardType.Password, ImeAction.Done, PasswordVisualTransformation(), onIme = { if (canSignIn) signIn() })
        // Its room is kept, so a wrong password moves nothing.
        Box(Modifier.fillMaxWidth().heightIn(min = CloudSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
            when (val failed = outcome) {
                PasswordSignIn.Wrong -> NotePill(stringResource(R.string.cloud_test_wrong), HappyTheme.colors.textDestructive)
                is PasswordSignIn.Locked -> NotePill(stringResource(R.string.cloud_test_locked, failed.minutes), HappyTheme.colors.textDestructive)
                is PasswordSignIn.Failed -> NotePill(cloudFailureMessage(failed.reason), HappyTheme.colors.textDestructive)
                PasswordSignIn.SignedIn, null -> Unit
            }
        }
    }
}

/** An attempt is out, from the press (the browser opening, Google's sheet) until it lands or ends. */
private val CloudAccountState.signingIn get() = this == CloudAccountState.InBrowser || this == CloudAccountState.Finishing

/** A Happy account's sign-in, never Happy Cloud's: the session ended, or why the last one failed. */
@Composable
private fun accountNote(state: CloudAccountState): Pair<String, Color?>? = when (state) {
    is CloudAccountState.SignedOut -> if (state.expired) stringResource(R.string.provider_accounts_sign_in_again) to null else null
    is CloudAccountState.Failed -> when (state.reason) {
        ServerAuthException.Reason.Unreachable, ServerAuthException.Reason.TimedOut -> networkProblem(R.string.network_unknown, state.failure)
        else -> stringResource(R.string.provider_accounts_sign_in_again)
    } to HappyTheme.colors.textDestructive
    else -> null
}

/** Every sign-in's four ways, in one order. While an attempt is out, or while [entering], its way spins and none can be pressed. */
@Composable
private fun cloudProviderButtons(
    state: CloudAccountState,
    onSignIn: (CloudProvider) -> Unit,
    onSignInWithGoogle: () -> Unit,
    onEmail: () -> Unit,
    remembered: CloudLastSignIn.Label?,
    entering: CloudLastSignIn.Method? = null,
    enabled: Boolean = true,
): List<CloudProviderButton> {
    // Which one was pressed, so the spinner is on it; kept while the browser is up, through a fold or unfold.
    var pressed by rememberSaveable { mutableStateOf<CloudProvider?>(null) }
    val out = state.signingIn || entering != null
    fun action(provider: CloudProvider, title: String, onPress: () -> Unit) = CloudAction(
        title,
        { pressed = provider; onPress() },
        enabled = enabled && !out,
        loading = if (entering != null) entering == CloudLastSignIn.Method.of(provider) else out && pressed == provider,
        control = when (provider) {
            CloudProvider.Apple -> com.slopus.happy.analytics.Control.SignInApple
            CloudProvider.Google -> com.slopus.happy.analytics.Control.SignInGoogle
            CloudProvider.GitHub -> com.slopus.happy.analytics.Control.SignInGithub
        },
    )
    val apple = action(CloudProvider.Apple, stringResource(R.string.cloud_sign_in_apple)) { onSignIn(CloudProvider.Apple) }
    val github = action(CloudProvider.GitHub, stringResource(R.string.cloud_sign_in_github)) { onSignIn(CloudProvider.GitHub) }
    val google = action(CloudProvider.Google, stringResource(R.string.cloud_sign_in_google), onSignInWithGoogle)
    // Its own screens, straight away: no spinner until it comes back signed in, but not while another attempt is out.
    val email = CloudAction(stringResource(R.string.cloud_sign_in_email), onEmail, enabled = enabled && !out, loading = entering == CloudLastSignIn.Method.Email, control = com.slopus.happy.analytics.Control.SignInEmail)
    return listOf(
        CloudProviderButton(CloudMark.Google, google, CloudTags.GOOGLE, remembered?.method == CloudLastSignIn.Method.Google),
        CloudProviderButton(CloudMark.Apple, apple, CloudTags.PRIMARY, remembered?.method == CloudLastSignIn.Method.Apple),
        CloudProviderButton(CloudMark.GitHub, github, CloudTags.SECONDARY, remembered?.method == CloudLastSignIn.Method.GitHub),
        CloudProviderButton(CloudMark.Email, email, CloudTags.EMAIL_SIGN_IN, remembered?.method == CloudLastSignIn.Method.Email),
    )
}

/**
 * The first screen of [com.slopus.happy.analytics.WelcomeVariant.LoginFirst]:
 * the intro ([com.slopus.happy.ui.start.IntroScreen]) with a Happy account's
 * four ways to sign in where its Continue is. The "or" and Scan QR code under
 * them stand where every first screen has them.
 */
@Composable
internal fun LoginScreen(
    state: CloudAccountState,
    scanning: Boolean,
    onSignIn: (CloudProvider) -> Unit,
    onSignInWithGoogle: () -> Unit,
    onEmail: () -> Unit,
    onScan: () -> Unit,
    onSetUpServer: () -> Unit,
    remembered: CloudLastSignIn.Label? = null,
    /** Signed in this way and going on: it spins, and nothing else can be pressed. */
    entering: CloudLastSignIn.Method? = null,
    onClose: (() -> Unit)? = null,
) {
    val buttons = cloudProviderButtons(state, onSignIn, onSignInWithGoogle, onEmail, remembered, entering, enabled = !scanning)
    val note = accountNote(state)
    val out = state.signingIn || entering != null
    StartFrame(
        tall = true,
        controls = { tint -> IntroControls(tint, enabled = !scanning && !out, onSetUpServer, onClose) },
        actions = { tint, tight -> LoginActions(note, buttons, tight) { SecondaryWay(tint, onScan, enabled = !out, loading = scanning) } },
    )
}

/**
 * The account step after the intro, to a Happy account: [SignUpSlide] still,
 * the four ways where [LoginScreen] has them, and in the second row
 * Continue without an account ([onSkip]).
 */
@Composable
internal fun AccountScreen(
    state: CloudAccountState,
    onSignIn: (CloudProvider) -> Unit,
    onSignInWithGoogle: () -> Unit,
    onEmail: () -> Unit,
    onSkip: () -> Unit,
    onBack: () -> Unit,
    remembered: CloudLastSignIn.Label? = null,
    entering: CloudLastSignIn.Method? = null,
) {
    val buttons = cloudProviderButtons(state, onSignIn, onSignInWithGoogle, onEmail, remembered, entering)
    val note = accountNote(state)
    val out = state.signingIn || entering != null
    StartFrame(
        tall = true,
        slides = listOf(SignUpSlide),
        controls = { tint -> CloudStepBar(ink = tint, onBack = onBack, end = null) },
        actions = { tint, tight ->
            LoginActions(note, buttons, tight) {
                QuietWay(stringResource(R.string.onboarding_continue_without_account), tint, onSkip, Modifier.testTag(CloudTags.SKIP_ACCOUNT), enabled = !out)
            }
        },
    )
}

/** The four ways, the last in the first button's row, over the second row ([second]). */
@Composable
private fun LoginActions(note: Pair<String, Color?>?, buttons: List<CloudProviderButton>, tight: Boolean, second: @Composable () -> Unit) {
    Column(Modifier.padding(bottom = StartSpec.cloudBottomPadding), horizontalAlignment = Alignment.CenterHorizontally) {
        CloudNote(note)
        CloudProviderButtons(buttons, if (tight) CloudProviderSpec.gapTight else CloudProviderSpec.gap)
        StartGroup { second() }
    }
}

/** Over the sign-in's first button, [CloudSpec.noteGap] clear of it. */
@Composable
private fun CloudNote(note: Pair<String, Color?>?) {
    if (note == null) return
    Box(Modifier.padding(horizontal = CloudSpec.sidePadding).widthIn(max = CloudSpec.columnMaxWidth)) { NotePill(note.first, note.second) }
    Spacer(Modifier.height(CloudSpec.noteGap))
}

private const val UNLOCK_TAPS = 10
private const val UNLOCK_MILLIS = 4_000L

/**
 * The welcome's frame, the first screen's with back (iOS's
 * CloudWelcomeLayout): the gradient, every Cloud step's bar ([CloudBar])
 * with a ⋮ holding Get help, [CloudSlides] where the first screen's slides are,
 * then the four buttons ([CloudProviderButtons]) as the first screen's
 * group: the first two where Start is, GitHub's and email's where
 * Scan QR code is, the last 24 above the bottom inset. The last sign-in's
 * [note], if any, is 12 over the first.
 *
 * The slides' top is measured off the first screen's own group
 * ([StartActions], composed unseen), so the two never drift apart. They
 * rise from it only as far as the taller group needs, 16 kept between, and
 * the whole scrolls once even 16 under the bar's row is too low.
 */
/** The welcome's slides' top under the bars: the first screen's, centred between the ⋮'s row and its group, 16 kept from each. */
private fun Density.welcomeSlidesTop(viewport: Int, slides: Int, reference: Int): Int {
    val top = (StartSpec.controlsPadding + StartSpec.control + StartGallerySpec.margin).roundToPx()
    return top + maxOf(0, viewport - top - slides - StartGallerySpec.margin.roundToPx() - reference) / 2
}

/** A window's welcome ([CloudDeck]): its art's square, the gap under it, and its height under the bars. */
internal class WelcomeDeck(val art: Dp, val compact: Boolean, val viewport: Int) {
    val artGap: Dp get() = if (compact) StartGallerySpec.artGapCompact else StartGallerySpec.artGap
}

/**
 * Room as tall as the welcome's slides sit under the bars ([CloudDeck]),
 * from its own measures: its slides' (art, gap, every Cloud slide's words,
 * dots) and the first screen's group, measured and never placed. What
 * follows it starts where the welcome's art does, so nothing jumps from
 * one screen to the next.
 */
@Composable
private fun WelcomeSlidesLead(deck: WelcomeDeck, text: Color) {
    Layout(
        contents = listOf(
            {
                Column(Modifier.fillMaxWidth().clearAndSetSemantics {}) {
                    Spacer(Modifier.height(deck.art))
                    Spacer(Modifier.height(deck.artGap))
                    SlideWordsRoom(CloudSlides, own = null, textColor = text, secondaryColor = text)
                    Spacer(Modifier.height(if (deck.compact) StartGallerySpec.dotsGapCompact else StartGallerySpec.dotsGap))
                    Spacer(Modifier.height(StartGallerySpec.dotTarget))
                }
            },
            { Box(Modifier.clearAndSetSemantics {}) { StartActions(StartWay.SelfHosted, {}, false, {}, {}, text, tagged = false) } },
        ),
    ) { (slides, start), constraints ->
        val loose = Constraints(maxWidth = constraints.maxWidth)
        val top = welcomeSlidesTop(deck.viewport, slides.single().measure(loose).height, start.single().measure(loose).height)
        layout(constraints.maxWidth, top) {}
    }
}

@Composable
private fun CloudDeck(
    note: Pair<String, Color?>?,
    buttons: List<CloudProviderButton>,
    onArtPress: (Long) -> Unit,
    onBack: (() -> Unit)?,
    still: Boolean,
) {
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxSize()) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) {
            val viewport = constraints.maxHeight
            val art = StartGallerySpec.artFor(maxWidth, maxHeight)
            val compact = maxHeight < StartGallerySpec.compactHeight
            Layout(
                contents = listOf(
                    {
                        StartGallery(
                            textColor = text,
                            secondaryColor = text.copy(alpha = StartSpec.SECONDARY_ALPHA),
                            dotColor = if (dark) StartSpec.darkDot else StartSpec.lightDot,
                            art = art,
                            compact = compact,
                            slides = if (still) CloudSlides.take(1) else CloudSlides,
                            onArtPress = onArtPress,
                            advanceMillis = CloudSpec.ADVANCE_MILLIS,
                            modifier = Modifier.testTag(CloudTags.SLIDES),
                        )
                    },
                    // Measured, never placed: the first screen's group, for where its slides are.
                    { Box(Modifier.clearAndSetSemantics {}) { StartActions(StartWay.SelfHosted, {}, false, {}, {}, text, tagged = false) } },
                    {
                        // Across the window, so a note over the buttons never moves them.
                        Column(Modifier.fillMaxWidth().padding(bottom = StartSpec.cloudBottomPadding), horizontalAlignment = Alignment.CenterHorizontally) {
                            CloudNote(note)
                            CloudProviderButtons(buttons, CloudProviderSpec.gap)
                        }
                    },
                ),
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            ) { (gallery, start, group), constraints ->
                val width = constraints.maxWidth
                val loose = Constraints(maxWidth = width)
                val slides = gallery.single().measure(loose)
                val reference = start.single().measure(loose)
                val actions = group.single().measure(loose)
                val top = (StartSpec.controlsPadding + StartSpec.control + StartGallerySpec.margin).roundToPx()
                val margin = StartGallerySpec.margin.roundToPx()
                val first = welcomeSlidesTop(viewport, slides.height, reference.height)
                val height = maxOf(viewport, top + slides.height + margin + actions.height)
                val y = first.coerceIn(top, height - actions.height - margin - slides.height)
                layout(width, height) {
                    slides.place((width - slides.width) / 2, y)
                    actions.place(0, height - actions.height)
                }
            }
        }
        CloudStepBar(ink = text, onBack = onBack, end = null)
    }
}

/** One of the welcome's ways to sign in: its [mark], its press, its test tag, and whether the last sign-in here was made with it. */
private class CloudProviderButton(val mark: CloudMark, val action: CloudAction, val tag: String, val lastUsed: Boolean = false)

/**
 * The welcome's marks, the accounts service's sign-in page's (happy-accounts
 * src/pages.rs): 20 square, in the button's ink, GitHub's 0.96 times as
 * large so the marks read as one size. Google's G keeps its four colours,
 * unaltered, as Google's branding guidelines require. Apple's is Apple's
 * own file, drawn [file] large ([CloudProviderSpec.appleLogo]: as tall as
 * the button, uncropped, its padding Apple's) and centred on the 20, as
 * Apple's guidelines for Sign in with Apple ask.
 */
private enum class CloudMark(@DrawableRes val drawable: Int, val inked: Boolean, val scale: Float = 1f, val file: DpSize? = null) {
    Apple(R.drawable.cloud_mark_apple, inked = true, file = CloudProviderSpec.appleLogo),
    Google(R.drawable.google_g, inked = false),
    GitHub(R.drawable.cloud_mark_github, inked = true, scale = 0.96f),
    Email(R.drawable.cloud_mark_email, inked = true),
}

/**
 * The welcome's buttons, the first screen's group's: Start's 50 tall pill,
 * 12 apart, its label's 17/22, at least its 280 wide.
 */
object CloudProviderSpec {
    val height = RoundButtonSize.Large.height
    val gap = StartSpec.buttonGap
    /** In a window short of room for the four ([StartGallerySpec.tightHeight]). */
    val gapTight = 8.dp
    val minWidth = StartSpec.connectMinWidth
    val mark = 20.dp
    val markGap = 12.dp
    /** The least room before the marks, and after the words. */
    val minInset = 16.dp
    /** Over and under one line of words, in [height]. */
    val inset = 14.dp
    /** Pressed, the see-through pills dim, as iOS's glass does. */
    const val PRESSED_ALPHA = 0.7f
    /** The first screen's toggle's track. */
    val line = 1.dp
    val lightFill = Color.White.copy(alpha = 0.8f)
    val lightLine = StartSpec.lightText.copy(alpha = 0.18f)
    val darkFill = Color(24, 21, 44).copy(alpha = 0.82f)
    val darkLine = Color.White.copy(alpha = 0.2f)

    /** Apple's logo file is as tall as the button: its 24 by 44 for a 44 tall one, here 50. */
    val appleLogo = DpSize(24.dp * 50 / 44, 50.dp)
    /** Last used's capsule, in from the pill's end. */
    val badgeInset = 20.dp
}

/**
 * The welcome's ways to sign in as the first screen's group (iOS's
 * CloudProviderButton): four of Start's pills, 12 apart, all as
 * wide as Start (280) or the widest label needs. All four are Scan QR
 * code's see-through surface, no line, none filled: no way in is put over
 * the others (Kirill). In each a 20 mark, 12, then the
 * words, laid from the start so the marks make one column and the words
 * start at one x, the widest line centred. Words that can't fit wrap and
 * the pill grows. Disabled is 50%; while one's attempt is out a spinner
 * takes its mark's place, in its ink, and the words stay where they are.
 */
@Composable
private fun CloudProviderButtons(buttons: List<CloudProviderButton>, gap: Dp) {
    val style = happyTextStyle(fontSize = RoundButtonSize.Large.fontSize, lineHeight = RoundButtonSize.Large.lineHeight, weight = FontWeight.SemiBold)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val widest = buttons.maxOf { with(density) { measurer.measure(it.action.title, style, maxLines = 1).size.width.toDp() } }
    val content = CloudProviderSpec.mark + CloudProviderSpec.markGap + widest
    val width = maxOf(CloudProviderSpec.minWidth, content + CloudProviderSpec.minInset * 2)
    // On whole pixels, so a mark and the spinner in its place land on the same ones.
    val start = with(density) { ((width - content) / 2).roundToPx().toDp() }
    Column(Modifier.widthIn(max = width).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
        buttons.forEach { CloudProviderPill(it, start, style) }
    }
}

@Composable
private fun CloudProviderPill(button: CloudProviderButton, start: Dp, style: TextStyle, said: String? = null) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    val action = button.action
    // None is filled: no way in is put over the others (Kirill), Apple's included.
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val fill = colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA * if (pressed) CloudProviderSpec.PRESSED_ALPHA else 1f)
    val shape = RoundedCornerShape(percent = 50)
    val lastUsed = stringResource(R.string.cloud_last_used)
    // Last used: a small capsule on the pill's top edge, toward its end, as iOS's.
    if (button.lastUsed) Box(Modifier.fillMaxWidth()) {
        CloudProviderPill(CloudProviderButton(button.mark, button.action, button.tag), start, style, said = lastUsed)
        Text(
            lastUsed,
            style = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold),
            color = if (dark) StartSpec.lightText else Color.White,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .offset(x = -CloudProviderSpec.badgeInset, y = -8.dp)
                .clip(RoundedCornerShape(percent = 50))
                .background(if (dark) Color.White else StartSpec.lightText)
                .padding(horizontal = 8.dp, vertical = 0.dp)
                .testTag(CloudTags.LAST_USED)
                .clearAndSetSemantics {},
        )
        return
    }
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = CloudProviderSpec.height)
            .then(if (said != null) Modifier.semantics { stateDescription = said } else Modifier)
            // The one pressed stays whole while its attempt is out; the others wait at half.
            .alpha(if (action.enabled || action.loading) 1f else 0.5f)
            .clip(shape)
            .background(fill)
            .clickable(interaction, indication = null, enabled = action.enabled && !action.loading, role = Role.Button, onClick = action.onClick)
            .testTag(button.tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(CloudProviderSpec.markGap),
            modifier = Modifier
                .padding(start = start, end = CloudProviderSpec.minInset, top = CloudProviderSpec.inset, bottom = CloudProviderSpec.inset),
        ) {
            val mark = button.mark
            // The mark's place is 20 whatever it is drawn at; Apple's file, larger, is centred on it, its own padding around its logo.
            Box(Modifier.size(CloudProviderSpec.mark).testTag(CloudTags.MARK), contentAlignment = Alignment.Center) {
                if (action.loading) {
                    CircularProgressIndicator(modifier = Modifier.size(CloudProviderSpec.mark).testTag(CloudTags.BUSY), color = ink, strokeWidth = 2.dp)
                    return@Box
                }
                Image(
                    painterResource(mark.drawable),
                    contentDescription = null,
                    colorFilter = if (mark.inked) ColorFilter.tint(ink) else null,
                    modifier = (mark.file?.let { Modifier.requiredSize(it) } ?: Modifier.matchParentSize()).graphicsLayer {
                        scaleX = mark.scale
                        scaleY = mark.scale
                    },
                )
            }
            Text(action.title, style = style, color = ink)
        }
    }
}

/** A quiet action in a screen's column: a surface pill, as the cards and the secondary buttons are, never bare text. */
@Composable
private fun CloudLink(action: CloudAction, tag: String) {
    val dark = HappyTheme.colors.dark
    RoundButton(
        title = action.title,
        onClick = action.onClick,
        enabled = action.enabled,
        display = RoundButtonDisplay.Inverted,
        contentColor = if (dark) StartSpec.darkText else StartSpec.lightText,
        modifier = Modifier
            .widthIn(min = StartSpec.connectMinWidth)
            .width(IntrinsicSize.Max)
            .clip(RoundedCornerShape(percent = 50))
            .background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .testTag(tag),
    )
}

/**
 * A server on the gradient, iOS's row (CloudServerRow), the whole of it
 * one tap all the way in (Steve): its picture, display name over `@name`,
 * then a chevron, a spinner centred on it once the row has been opening
 * [CloudServersSpec.SPINNER_DELAY], so a quick open shows nothing. Not
 * [enabled] while another opens: dimmed, and a tap does nothing. TalkBack
 * reads it as its name and handle, a button.
 */
@Composable
internal fun ServerRow(
    server: CloudServer,
    opening: Boolean,
    enabled: Boolean,
    image: suspend (String) -> ByteArray?,
    ink: Color,
    /** What a tap does, as TalkBack says it; null where the screen's own words say it (choosing one). */
    clickLabel: String? = stringResource(if (server.onboardingChatOpen) R.string.cloud_server_continue_label else R.string.cloud_server_open_label, rowTitle(server)),
    /** Whose server it is, read by TalkBack before it where a list holds several accounts'. */
    owner: String? = null,
    /**
     * A row of its account's card, which is its ground and its shape. The name then takes two lines at most and the
     * handle all it needs, so servers whose names start alike are told apart; else a card of its own, a line each.
     */
    grouped: Boolean = false,
    onOpen: () -> Unit,
) {
    val quiet = ink.copy(alpha = StartSpec.SECONDARY_ALPHA)
    val title = rowTitle(server)
    // As iOS's: a private server's generated handle means nothing to its person.
    val subtitle = when {
        server.onboardingChatOpen -> stringResource(R.string.cloud_server_onboarding_subtitle)
        server.isPrivate -> stringResource(R.string.cloud_server_private_subtitle)
        else -> "@${server.name}"
    }
    val spinning by produceState(false, opening) {
        value = false
        if (opening) {
            delay(CloudServersSpec.SPINNER_DELAY)
            value = true
        }
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .testTag(CloudTags.server(server.name))
            .alpha(if (enabled || opening) 1f else CloudServersSpec.DISABLED_ROW_ALPHA)
            .heightIn(min = CloudServersSpec.rowHeight)
            .then(if (grouped) Modifier else Modifier.serverCard())
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = clickLabel, onClick = onOpen)
            .then(if (owner == null) Modifier else Modifier.semantics { contentDescription = "$owner, $title, $subtitle" })
            .padding(horizontal = if (grouped) ServerDirectorySpec.inset else CloudServersSpec.rowPadding, vertical = CloudServersSpec.rowPadding),
    ) {
        ServerAvatar(server, image, CloudServersSpec.rowPicture)
        Spacer(Modifier.width(CloudServersSpec.rowTextGap))
        Column(Modifier.weight(1f)) {
            Text(title, style = CloudServersSpec.name, color = ink, maxLines = if (grouped) 2 else 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = CloudServersSpec.handle, color = quiet, maxLines = if (grouped) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(CloudServersSpec.rowTextGap))
        // As iOS's: picking a server whose onboarding is open continues it, and its button says so.
        if (server.onboardingChatOpen) {
            RoundButton(
                stringResource(R.string.common_continue), onOpen, Modifier.width(IntrinsicSize.Max).testTag(CloudTags.join(server.name)),
                size = RoundButtonSize.Small, enabled = enabled || opening, loading = opening && spinning,
            )
        } else Box(Modifier.width(CloudServersSpec.rowTrailing).testTag(CloudTags.join(server.name)), contentAlignment = Alignment.Center) {
            if (opening && spinning) {
                CircularProgressIndicator(color = quiet, strokeWidth = 2.dp, modifier = Modifier.requiredSize(CloudServersSpec.rowSpinner).testTag(CloudTags.BUSY))
            } else {
                Icon(Ionicon.ChevronForward, CloudServersSpec.rowChevron, quiet.copy(alpha = quiet.alpha * CloudServersSpec.CHEVRON_ALPHA), Modifier.testTag(CloudTags.CHEVRON))
            }
        }
    }
}

/** The see-through card servers are on, over the gradient. */
@Composable
internal fun Modifier.serverCard(): Modifier =
    clip(RoundedCornerShape(CloudServersSpec.rowRadius)).background(HappyTheme.colors.surface.copy(alpha = CloudServersSpec.ROW_ALPHA))

/** A server's name in [ServerRow], as iOS's: an open onboarding chat has no real name yet, a private server without one is Personal. */
@Composable
private fun rowTitle(server: CloudServer): String = when {
    server.onboardingChatOpen -> stringResource(R.string.cloud_server_onboarding_title)
    else -> server.shownTitle(stringResource(R.string.cloud_server_private_title))
}

/**
 * A server's picture: its ThumbHash at once, the bytes dissolving in over it
 * once fetched. Without a picture, the placeholder its bare name picks, as
 * desktop's rail and iOS's list pick it, and as its connection will wear
 * ([com.slopus.happy.connection.AgentConnections.placeholderSeed]).
 */
@Composable
private fun ServerAvatar(server: CloudServer, image: suspend (String) -> ByteArray?, size: Dp) {
    val picture = server.image
    if (picture == null) {
        PlaceholderAvatar(server.name, size, animated = false)
        return
    }
    val bytes by produceState<ByteArray?>(null, picture.url) { value = image(picture.url) }
    val placeholder = rememberThumbHash(picture.thumbhash)
    Box(Modifier.size(size).clip(CircleShape).background(HappyTheme.colors.surfaceHigh)) {
        when {
            bytes != null -> RemoteImage(bytes, null, Modifier.matchParentSize(), cacheKey = picture.url, placeholder = placeholder)
            placeholder != null -> Image(placeholder, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        }
    }
}

/**
 * Create your server, desktop's step 0 (CloudConnectScreen.tsx): the
 * server's picture over the title, a rounded square, the placeholder
 * [seed] picks until one is set ("Set server avatar"); its name, typed as
 * `@name` like a username, said to be free or not as the person pauses, in
 * a line whose room is always kept, so nothing moves as it changes; then
 * Create. The account's [first] server says so.
 *
 * Create waits for no check (iOS's 0e742d98e): it is on as soon as the
 * name is valid, and only an answer that the name is taken or reserved
 * turns it off; otherwise the server's answer to Create decides. [busy]
 * from Create until the server is open: the keyboard down, the field and
 * picture off and Create spinning; let go of (refused, no network), the
 * field takes the keyboard again.
 */
@Composable
fun CloudCreateScreen(
    name: String,
    availability: CloudName?,
    busy: Boolean,
    failure: CloudException.Reason?,
    onName: (String) -> Unit,
    onCreate: () -> Unit,
    onBack: () -> Unit,
    first: Boolean = false,
    seed: String = "",
    picture: ImageBitmap? = null,
    onChoosePicture: () -> Unit = {},
    /** The service's own sentence for [failure], said in its place (a second server while Happy Cloud has a waitlist). */
    failureMessage: String? = null,
    /** [name] is still being typed: nothing is said of it until the person pauses. */
    typing: Boolean = false,
) {
    val colors = HappyTheme.colors
    val focus = LocalFocusManager.current
    val taken = availability == CloudName.Taken || availability == CloudName.Reserved
    val canCreate = CloudNames.valid(name) && !taken && !busy
    CloudFrame(
        title = stringResource(R.string.cloud_create),
        body = stringResource(if (first) R.string.cloud_create_first_detail else R.string.cloud_create_detail),
        primary = CloudAction(stringResource(R.string.cloud_create_button), onCreate, enabled = canCreate, loading = busy, control = com.slopus.happy.analytics.Control.CreateServerCreate),
        onBack = onBack,
        columnMaxWidth = CloudProfileSpec.columnMaxWidth,
        // Create held above the keyboard, as Create your profile's Continue.
        pinActions = true,
        top = {
            ProfilePicturePicker(
                picture, seed, enabled = !busy, onChoosePicture,
                shape = RoundedCornerShape(percent = 25),
                labels = R.string.cloud_create_set_picture to R.string.cloud_create_change_picture,
            )
        },
    ) {
        val field = remember { FocusRequester() }
        LaunchedEffect(busy) {
            if (busy) focus.clearFocus(force = true) else field.requestFocus()
        }
        CloudField(
            name, onName, stringResource(R.string.cloud_name_placeholder), CloudTags.NAME, !busy, KeyboardType.Uri, ImeAction.Done,
            onIme = { if (canCreate) onCreate() },
            statusBelow = null, modifier = Modifier.focusRequester(field), prefix = "@",
        )
        val handle = "@$name"
        // Plain words under the field, as desktop's hint: no pill, and the
        // gradient's own violet and rose, never a bright green or red (Kirill).
        val good = if (colors.dark) CloudWaitlistSpec.darkGood else CloudWaitlistSpec.lightGood
        val bad = if (colors.dark) CloudWaitlistSpec.darkBad else CloudWaitlistSpec.lightBad
        val (note, color) = when {
            failure != null && failure != CloudException.Reason.Taken -> (failureMessage ?: cloudFailureMessage(failure)) to bad
            // Sent: what is under way, in place of what was said of the name.
            busy -> stringResource(R.string.cloud_connecting, handle) to null
            name.isEmpty() -> null to null
            typing && !CloudNames.valid(name) -> null to null
            !CloudNames.valid(name) -> stringResource(R.string.cloud_name_rules) to bad
            availability == null -> stringResource(R.string.cloud_name_checking) to null
            availability == CloudName.Available -> stringResource(R.string.cloud_name_available, handle) to good
            availability == CloudName.Taken -> stringResource(R.string.cloud_name_taken, handle) to bad
            availability == CloudName.Reserved -> stringResource(R.string.cloud_name_reserved, handle) to bad
            else -> stringResource(R.string.cloud_name_rules) to bad
        }
        val ink = if (colors.dark) StartSpec.darkText else StartSpec.lightText
        // Its room is kept whatever it says, nothing included.
        Box(Modifier.fillMaxWidth().heightIn(min = CloudSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
            if (note != null) {
                Text(
                    note,
                    style = CloudWaitlistSpec.status.copy(fontWeight = if (color != null) FontWeight.SemiBold else FontWeight.Normal),
                    color = color ?: ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/**
 * An invite link's screen, in desktop's words (CloudInviteScreen.tsx): the
 * server's picture in the scene's place, "Join <server>", its `@name` and
 * the role it gives, who invited the person and when the invite runs out
 * ("Expires …"), all before any sign-in, then Join, or "Sign in to join"
 * when [signedIn] isn't, which signs in to Happy Cloud first, and Not now.
 * While it is asked for: "Opening your invitation". An invite that can't be used is titled by why
 * (invalid, expired, revoked, used up, already accepted), with the
 * service's own sentence for it under the details (the app's own where it
 * sent none, or nothing was asked) and OK as its one way out; another
 * address's offers signing in with another email. That sentence is where
 * the invite ended, the screen's own words: in the text's colour, in its
 * place under the details, no warning.
 *
 * What only didn't work this time (Happy Cloud out of reach for the
 * preview or the accept, the sign-in over) is a toast over the top of the
 * screen instead ([Toast]), until it is closed ([onCloseFailure], after
 * which [failureClosed]) or the person presses again; an accept that
 * couldn't be asked reads Try again on the same button meanwhile. Every
 * step keeps one layout, so nothing jumps as it loads, joins or fails:
 * room for the picture, a title, a two-line body, a line for the inviter,
 * a note's room for the expiry or for why the invite is over, and two
 * buttons as wide as the column.
 */
@Composable
fun CloudInviteScreen(
    step: CloudInviteStep,
    signedIn: Boolean,
    image: suspend (String) -> ByteArray?,
    onJoin: () -> Unit,
    onRetry: () -> Unit,
    onOtherAccount: () -> Unit,
    onBack: () -> Unit,
    /** The failure's toast was closed: it stays away until something fails anew. */
    failureClosed: Boolean = false,
    onCloseFailure: () -> Unit = {},
) {
    val colors = HappyTheme.colors
    val preview = when (step) {
        is CloudInviteStep.Ready -> step.preview
        is CloudInviteStep.Refused -> step.preview
        else -> null
    }
    val server = preview?.server ?: (step as? CloudInviteStep.Joined)?.server
    val refusal = (step as? CloudInviteStep.Refused)?.refusal
    val failure = (step as? CloudInviteStep.Unloaded)?.reason ?: (step as? CloudInviteStep.Ready)?.failure
    // Why the invite is over, under the details: the service's own sentence where it answered with one; the app's where nothing was
    // asked (a link with no usable token) or nothing came. Another address's keeps the app's, which names the address and what to do.
    val sentence = (step as? CloudInviteStep.Refused)?.sentence
    val problem = when (refusal) {
        null -> null
        CloudInviteRefusal.Expired -> sentence ?: stringResource(R.string.cloud_invite_expired)
        CloudInviteRefusal.Revoked -> sentence ?: stringResource(R.string.cloud_invite_revoked)
        CloudInviteRefusal.UsedUp -> sentence ?: stringResource(R.string.cloud_invite_used_up)
        CloudInviteRefusal.Accepted -> sentence ?: stringResource(R.string.cloud_invite_accepted)
        CloudInviteRefusal.Unknown -> sentence ?: stringResource(R.string.cloud_invite_unknown)
        is CloudInviteRefusal.EmailMismatch -> refusal.emailHint?.let { stringResource(R.string.cloud_invite_email_mismatch, CloudEmail.unbroken(it)) }
            ?: stringResource(R.string.cloud_invite_email_mismatch_unknown)
    }
    // The offer says when it runs out, before any sign-in, in the room a problem would take: nothing moves as one comes.
    val locale = LocalConfiguration.current.locales[0]
    val expiry = (step as? CloudInviteStep.Ready)?.preview?.expiresAt?.let { stringResource(R.string.cloud_invite_expires, inviteExpiry(it, locale)) }
    val note = problem?.let { InviteNote(it, problem = true) } ?: expiry?.let { InviteNote(it, problem = false) }
    val joining = (step as? CloudInviteStep.Ready)?.joining == true || step is CloudInviteStep.Joined
    val join = stringResource(
        when {
            !signedIn -> R.string.cloud_invite_sign_in
            // The accept couldn't be asked (offline, the service down): the same press asks it again.
            step is CloudInviteStep.Ready && step.failure != null && step.failure != CloudException.Reason.SignInRequired -> R.string.team_server_try_again
            else -> R.string.cloud_join_button
        },
    )
    val notNow = CloudAction(stringResource(R.string.cloud_invite_not_now), onBack, enabled = !joining, control = com.slopus.happy.analytics.Control.InviteDecline)
    val (primary, secondary) = when {
        refusal is CloudInviteRefusal.EmailMismatch -> CloudAction(stringResource(R.string.cloud_invite_other_email), onOtherAccount, control = com.slopus.happy.analytics.Control.InviteSwitchAccount) to notNow
        refusal != null -> CloudAction(stringResource(R.string.common_ok), onBack, control = com.slopus.happy.analytics.Control.Close) to null
        step is CloudInviteStep.Unloaded -> CloudAction(stringResource(R.string.team_server_try_again), onRetry, control = com.slopus.happy.analytics.Control.Retry) to notNow
        else -> CloudAction(join, onJoin, enabled = step is CloudInviteStep.Ready && !joining, loading = joining, control = com.slopus.happy.analytics.Control.InviteAccept) to notNow
    }
    val line = happyTextStyle(fontSize = 15, lineHeight = 20)
    CloudFrame(
        // What didn't work this time, and may the next: over the top, where it moves nothing.
        notice = failure?.takeIf { !failureClosed }?.let { CloudNotice(cloudFailureMessage(it), onCloseFailure) },
        title = when {
            refusal == null && server != null -> stringResource(R.string.cloud_invite_title, server.title)
            refusal == null -> stringResource(if (step is CloudInviteStep.Unloaded) R.string.cloud_invite_failed_title else R.string.cloud_invite_loading_title)
            else -> stringResource(
                when (refusal) {
                    // The invite is fine; it's the account that isn't the one invited.
                    is CloudInviteRefusal.EmailMismatch -> R.string.cloud_invite_wrong_email
                    CloudInviteRefusal.Unknown -> R.string.cloud_invite_title_invalid
                    CloudInviteRefusal.Expired -> R.string.cloud_invite_title_expired
                    CloudInviteRefusal.Revoked -> R.string.cloud_invite_title_revoked
                    CloudInviteRefusal.UsedUp -> R.string.cloud_invite_title_used_up
                    CloudInviteRefusal.Accepted -> R.string.cloud_invite_title_accepted
                },
            )
        },
        // Desktop's line: the server's `@name` and the role it gives.
        body = when {
            preview != null -> preview.roleName?.let { stringResource(R.string.cloud_invite_detail, "@${preview.server.name}", it) } ?: "@${preview.server.name}"
            step is CloudInviteStep.Loading -> stringResource(R.string.cloud_invite_loading)
            else -> ""
        },
        bodyMinLines = 2,
        top = {
            Box(Modifier.size(CloudSpec.art), contentAlignment = Alignment.Center) {
                Crossfade(preview?.server, animationSpec = tween(CloudSpec.SWAP_MILLIS), label = "invite server") { server ->
                    if (server != null) {
                        ServerAvatar(server, image, CloudSpec.inviteServerAvatar)
                    } else {
                        Box(Modifier.size(CloudSpec.inviteServerAvatar).clip(CircleShape).background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)), contentAlignment = Alignment.Center) {
                            if (step is CloudInviteStep.Loading) Spinner() else Icon(Ionicon.LinkOutline, CloudSpec.inviteServerAvatar / 3, colors.textSecondary)
                        }
                    }
                }
            }
        },
        primary = primary,
        secondary = secondary,
        steadyButtons = true,
        onBack = onBack,
    ) {
        Crossfade(preview, animationSpec = tween(CloudSpec.SWAP_MILLIS), label = "invite details") { shown ->
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.height(CloudSpec.inviterAvatar).testTag(CloudTags.INVITER),
                ) {
                    val inviter = shown?.inviter
                    if (inviter != null) {
                        InviterAvatar(inviter.name, inviter.image, image, CloudSpec.inviterAvatar)
                        Text(stringResource(R.string.cloud_invite_inviter, inviter.name), style = line, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().heightIn(min = CloudSpec.inviteNote), contentAlignment = Alignment.TopCenter) {
            Crossfade(note, animationSpec = tween(CloudSpec.SWAP_MILLIS), label = "invite note") { shown ->
                when {
                    shown == null -> Unit
                    // The invite's own end: plain words, the screen's, in the text's colour.
                    shown.problem -> Text(
                        shown.text,
                        // Its lines of a length: no last word alone under the rest.
                        style = line.copy(lineBreak = LineBreak.Heading),
                        color = if (colors.dark) StartSpec.darkText else StartSpec.lightText,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().testTag(CloudTags.INVITE_PROBLEM),
                    )
                    else -> Box(Modifier.testTag(CloudTags.INVITE_EXPIRY)) { NotePill(shown.text, null) }
                }
            }
        }
    }
}

/** The line under an invite's details: why the invite is over ([problem]), else when the offer runs out. */
private data class InviteNote(val text: String, val problem: Boolean)

/** When an invite runs out, as [locale] writes a date and a time, in the phone's time zone ([zone]). */
internal fun inviteExpiry(at: Long, locale: java.util.Locale, zone: java.util.TimeZone = java.util.TimeZone.getDefault()): String =
    java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT, locale).apply { timeZone = zone }.format(java.util.Date(at))

/** Who sent an invite: their picture, or their initials on the surface without one. */
@Composable
private fun InviterAvatar(name: String, picture: String?, image: suspend (String) -> ByteArray?, size: Dp) {
    val colors = HappyTheme.colors
    val bytes by produceState<ByteArray?>(null, picture) { value = picture?.let { image(it) } }
    Box(Modifier.size(size).clip(CircleShape).background(colors.surfaceHigh), contentAlignment = Alignment.Center) {
        val shown = bytes
        if (shown != null) {
            RemoteImage(shown, null, Modifier.matchParentSize(), cacheKey = picture)
        } else {
            val initials = remember(name) { name.trim().split(Regex("\\s+")).filter(String::isNotEmpty).take(2).joinToString("") { it.take(1) }.uppercase() }
            Text(initials, style = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold), color = colors.textSecondary)
        }
    }
}

/**
 * Continue with email, its first step: the address, then Send code, which
 * mails a one-time code to it (`POST /v2/auth/email/start`) and goes on to
 * [CloudEmailCodeScreen]. Why it was refused is said over the top of the
 * screen ([emailNotice]), which moves nothing, until it is closed
 * ([onDismiss]) or the address is typed at again. While the service asks
 * to wait ([wait], seconds), Send code says how long.
 */
@Composable
fun CloudEmailScreen(
    email: String,
    busy: Boolean,
    outcome: EmailSignIn?,
    wait: Long,
    onEmail: (String) -> Unit,
    onSend: () -> Unit,
    onBack: () -> Unit,
    onDismiss: () -> Unit = {},
    fromWelcome: Boolean = false,
) {
    val canSend = CloudEmail.plausible(email) && wait <= 0 && !busy
    CloudFrame(
        title = stringResource(R.string.cloud_email_title),
        body = stringResource(if (fromWelcome) R.string.onboarding_welcome_email_body else R.string.cloud_email_detail),
        art = R.raw.state_closed_lock,
        primary = CloudAction(
            if (wait > 0) stringResource(R.string.cloud_email_wait, CloudEmail.countdown(wait)) else stringResource(R.string.cloud_email_send),
            onSend,
            enabled = canSend,
            loading = busy,
            control = com.slopus.happy.analytics.Control.EmailSendCode,
        ),
        notice = emailNotice(outcome, onDismiss, fromWelcome),
        onBack = onBack,
    ) {
        CloudField(email, onEmail, stringResource(R.string.cloud_email_placeholder), CloudTags.EMAIL, !busy, KeyboardType.Email, ImeAction.Done, autofill = ContentType.EmailAddress, onIme = { if (canSend) onSend() })
    }
}

/**
 * Continue with email, its second step: the 6-digit code mailed to [email],
 * checked as its sixth digit comes, or with Verify (`POST
 * /v2/auth/email/verify`). The field stays enabled through a check, so the
 * keyboard stays up for the next try.
 *
 * The field is all there is to fill, and the app never reads the clipboard
 * itself. It carries the one-time-code autofill hint
 * ([ContentType.SmsOtpCode]), and whatever arrives in it by the system's
 * own means (the keyboard's clipboard suggestion, a long-press Paste,
 * autofill) is read for its code ([CloudEmail.entered]): the first run of
 * exactly six digits in it, so a whole "Your code is 493021" pasted there
 * is checked as typing it would be.
 *
 * At the bottom, Verify, then Resend code, which waits a minute after each
 * code ([resendWait]), then Change email, which goes back to the address.
 * While the service asks to wait ([wait]), Verify and Resend both say how
 * long.
 *
 * Nothing said moves anything: why a code was refused, a wait, a failed
 * resend, and a resend's "We sent you a new code." are a toast over the
 * top of the screen ([emailNotice]), there until it is closed
 * ([onDismiss]) or the person types or presses again.
 */
@Composable
fun CloudEmailCodeScreen(
    email: String,
    code: String,
    busy: Boolean,
    outcome: EmailSignIn?,
    wait: Long,
    resendWait: Long,
    onCode: (String) -> Unit,
    onVerify: () -> Unit,
    onResend: () -> Unit,
    onChangeEmail: () -> Unit,
    onBack: () -> Unit,
    onDismiss: () -> Unit = {},
    fromWelcome: Boolean = false,
) {
    val resendIn = maxOf(wait, resendWait)
    val canVerify = code.length == CloudEmail.CODE_LENGTH && wait <= 0 && !busy
    CloudFrame(
        title = stringResource(R.string.cloud_email_code_title),
        body = stringResource(R.string.cloud_email_code_detail, CloudEmail.unbroken(email)),
        art = R.raw.state_tickets,
        primary = CloudAction(
            if (wait > 0) stringResource(R.string.cloud_email_wait, CloudEmail.countdown(wait)) else stringResource(R.string.cloud_email_verify),
            onVerify,
            enabled = canVerify,
            loading = busy,
            control = com.slopus.happy.analytics.Control.EmailCodeVerify,
        ),
        secondary = CloudAction(
            if (resendIn > 0) stringResource(R.string.cloud_email_resend_in, CloudEmail.countdown(resendIn)) else stringResource(R.string.cloud_email_resend),
            onResend,
            control = com.slopus.happy.analytics.Control.EmailCodeResend,
            enabled = resendIn <= 0 && !busy,
        ),
        tertiary = CloudAction(stringResource(R.string.cloud_email_change), onChangeEmail, enabled = !busy, control = com.slopus.happy.analytics.Control.EmailCodeChangeEmail),
        notice = emailNotice(outcome, onDismiss, fromWelcome),
        onBack = onBack,
    ) {
        CloudField(
            code,
            { onCode(CloudEmail.entered(code, it)) },
            stringResource(R.string.cloud_email_code_placeholder),
            CloudTags.EMAIL_CODE,
            // Never disabled: the keyboard stays up through a check, for the next try.
            true,
            KeyboardType.NumberPassword,
            ImeAction.Done,
            autofill = ContentType.SmsOtpCode,
            onIme = { if (canVerify) onVerify() },
        )
    }
}

/**
 * What an email step says over its top: why it was refused, as a warning;
 * a resend's new code, quietly. In our words, or the service's own where
 * it gave some, shown as they came.
 */
@Composable
private fun emailNotice(outcome: EmailSignIn?, onClose: () -> Unit, fromWelcome: Boolean): CloudNotice? {
    val text = when (outcome) {
        EmailSignIn.Sent -> return CloudNotice(stringResource(R.string.cloud_email_resent), onClose, ToastTone.Notice)
        EmailSignIn.InvalidEmail -> stringResource(R.string.cloud_email_invalid)
        EmailSignIn.InvalidCode -> stringResource(R.string.cloud_email_code_wrong)
        EmailSignIn.Unavailable -> stringResource(R.string.cloud_email_unavailable)
        is EmailSignIn.Unsupported -> outcome.message?.takeUnless { fromWelcome } ?: stringResource(R.string.cloud_email_unsupported)
        is EmailSignIn.RateLimited -> outcome.message?.takeUnless { fromWelcome } ?: stringResource(R.string.cloud_email_rate_limited)
        is EmailSignIn.Failed -> if (fromWelcome) stringResource(R.string.cloud_email_unavailable) else cloudFailureMessage(outcome.reason)
        EmailSignIn.SignedIn, null -> return null
    }
    return CloudNotice(text, onClose)
}

/** Continue with email's rules: what may be sent, what is typed, and how a wait reads. */
internal object CloudEmail {
    const val CODE_LENGTH = 6
    /** A new code waits this long after the last one. */
    const val RESEND_SECONDS = 60L

    /** Worth asking the service about: something, an @, something; it decides the rest (`invalid_email`). */
    fun plausible(email: String): Boolean {
        val at = email.trim().indexOf('@')
        return at > 0 && at < email.trim().length - 1
    }

    /** A code as typed into the field: its digits, at most six. */
    fun typedCode(text: String): String = text.filter { it in '0'..'9' }.take(CODE_LENGTH)

    /**
     * The code in a text that came whole (a mail's line, its subject, the
     * code alone): the first run of exactly six digits, never six out of a
     * longer number. Null when there is none.
     */
    fun pastedCode(text: CharSequence?): String? = text?.let(SIX_DIGITS::find)?.value

    /**
     * What the code field holds once its text is [text], having shown
     * [shown]. A key at a time, it is what was typed ([typedCode]). More
     * than one character arriving at once is the system's doing (the
     * keyboard's clipboard suggestion, Paste, autofill): the code in what
     * arrived ([pastedCode]) takes the field's place, whatever was there;
     * with none in it, the code the whole text now makes; with none there
     * either, its digits as typed.
     */
    fun entered(shown: String, text: String): String {
        val before = text.commonPrefixWith(shown).length
        val after = text.substring(before).commonSuffixWith(shown.substring(before)).length
        val arrived = text.substring(before, text.length - after)
        if (arrived.length <= 1) return typedCode(text)
        return pastedCode(arrived) ?: pastedCode(text) ?: typedCode(text)
    }

    private val SIX_DIGITS = Regex("(?<![0-9])[0-9]{$CODE_LENGTH}(?![0-9])")

    /** [email] kept on one line: word joiners between its characters, so it never breaks at its dot or @. */
    fun unbroken(email: String): String = email.toList().joinToString("\u2060")

    /** A wait as m:ss, the same in every language. */
    fun countdown(seconds: Long): String = "%d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)
}

/**
 * A Happy Cloud server's sign-in, in place of the plain team server screen:
 * "Connecting to @name…" while the account's server token is asked for and
 * checked with the server; or why it failed, with Try again and the way
 * back to Your servers. Never a wait without end: after
 * [ServerSignInFlow.CONNECT_MILLIS] it says Happy
 * couldn't connect, and what the network is doing where that is known. Failing moves nothing: the title, the line's room and the
 * actions' are kept either way.
 */
@Composable
fun CloudConnectingScreen(handle: String, failed: ServerAuthException.Reason?, onRetry: () -> Unit, onBack: () -> Unit) {
    var tries by remember { mutableIntStateOf(0) }
    var timedOut by remember { mutableStateOf(false) }
    LaunchedEffect(failed, tries) {
        timedOut = false
        if (failed != null) return@LaunchedEffect
        delay(ServerSignInFlow.CONNECT_MILLIS)
        timedOut = true
    }
    val back = CloudAction(stringResource(R.string.cloud_back_to_servers), onBack, control = com.slopus.happy.analytics.Control.Back)
    val network = rememberNetworkDiagnosis()
    if (failed != null || timedOut) {
        val context = LocalContext.current
        val unreachable = failed == null || failed == ServerAuthException.Reason.Unreachable || failed == ServerAuthException.Reason.TimedOut
        // Connecting's art stays: the step failed in place.
        CloudFrame(
            title = stringResource(R.string.team_server_failed),
            // Out of reach or out of time is the network's, never the server's.
            body = when {
                !unreachable -> stringResource(failureText(failed!!))
                network == NetworkDiagnosis.Unknown -> stringResource(R.string.cloud_connect_timed_out, handle)
                else -> stringResource(networkProblemText(network, R.string.cloud_unreachable, cloud = true))
            },
            art = R.raw.state_boba,
            // A Wi-Fi waiting at its sign-in page is signed in to first; once it is, Try again is back.
            primary = if (unreachable && network == NetworkDiagnosis.CaptivePortal(signIn = true)) {
                CloudAction(stringResource(R.string.network_sign_in), { context.openNetworkSignIn() })
            } else {
                CloudAction(stringResource(R.string.team_server_try_again), control = com.slopus.happy.analytics.Control.Retry, onClick = {
                    tries++
                    onRetry()
                })
            },
            secondary = back,
            steadyButtons = true,
            onBack = onBack,
        ) { Box(Modifier.size(CloudSpec.spinner)) }
        return
    }
    CloudFrame(
        title = stringResource(R.string.cloud_connecting, handle),
        body = "",
        art = R.raw.state_boba,
        steadyButtons = true,
        keepsPrimaryRoom = true,
        onBack = onBack,
    ) { Spinner() }
}

/**
 * Create your profile: a new member's name and picture on a Happy Cloud
 * server, on the gradient as the screens before it, its column at most
 * [CloudProfileSpec.columnMaxWidth]. The server has no profile for them
 * until it is named (`userId: null`). Their picture 120 round over the
 * title, the placeholder [seed] picks until one is chosen (the server's
 * own, as its connection will wear it: never the name, which may arrive
 * late or be typed over), with a camera
 * badge; it and "Add photo" (then "Change photo") under it open the
 * picker. The field starts from [suggested] (the server's, on Happy Cloud
 * the account's) with the keyboard up; Continue saves the name, then the
 * picture, which is optional, spinning through both. [failed]: the name
 * wasn't saved, said in plain words.
 */
@Composable
internal fun CloudProfileScreen(
    /** The server as its team sees it: its display name, else its bare name, in bold. */
    server: String,
    seed: String,
    suggested: String?,
    photo: ImageBitmap?,
    saving: Boolean,
    failed: Boolean,
    onChoosePhoto: () -> Unit,
    onSubmit: (String) -> Unit,
    onBack: (() -> Unit)?,
    /** Continue's `control_used` name: a gate's own on onboarding's profile step. */
    saveControl: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.ProfileSave,
    /** The picture over the name; false asks for the name alone (the onboarding chat's profile card). */
    withPhoto: Boolean = true,
) {
    // The cursor after a suggested name, as iOS: ready to add to it or take it.
    var field by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(suggested.orEmpty().let { TextFieldValue(it, TextRange(it.length)) }) }
    // A suggestion arriving after the screen opened fills the field while it is still empty, as iOS.
    LaunchedEffect(suggested) { if (field.text.isEmpty() && !suggested.isNullOrBlank()) field = TextFieldValue(suggested, TextRange(suggested.length)) }
    val name = field.text
    // The server's name in bold, then the change-it-later sentence in the same paragraph (desktop's).
    val detail = stringResource(R.string.cloud_profile_detail, server)
    val later = stringResource(R.string.cloud_profile_change_later)
    val body = remember(detail, later, server) {
        buildAnnotatedString {
            append(detail)
            val at = detail.indexOf(server)
            if (at >= 0) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), at, at + server.length)
            append(" ")
            append(later)
        }
    }
    CloudFrame(
        title = stringResource(R.string.cloud_profile_title),
        richBody = body,
        primary = CloudAction(stringResource(R.string.common_continue), { onSubmit(name) }, enabled = name.isNotBlank() && !saving, loading = saving, control = saveControl),
        onBack = onBack,
        columnMaxWidth = CloudProfileSpec.columnMaxWidth,
        top = if (withPhoto) ({ ProfilePicturePicker(photo, seed, enabled = !saving, onChoosePhoto) }) else null,
        // Continue held above the keyboard, as onboarding's steps are.
        pinActions = true,
    ) {
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { if (!saving) focus.requestFocus() }
        CloudNameField(
            field,
            { field = it },
            enabled = !saving,
            onDone = { if (name.isNotBlank() && !saving) onSubmit(name) },
            modifier = Modifier.focusRequester(focus),
        )
        // Its room is kept, so saying it moves nothing.
        Box(Modifier.fillMaxWidth().heightIn(min = CloudSpec.statusRoom), contentAlignment = Alignment.TopCenter) {
            if (failed) NotePill(stringResource(R.string.cloud_profile_name_failed), HappyTheme.colors.textDestructive)
        }
    }
}

object CloudProfileTags {
    const val PICTURE = "cloudProfile.picture"
    const val PHOTO = "cloudProfile.photo"
}

object CloudProfileSpec {
    val picture = 120.dp
    val badge = 36.dp
    val badgeIcon = 18.dp
    val buttonGap = 6.dp
    val buttonHeight = 32.dp
    /** Narrower than the other Cloud screens': a field and a picture, not a list. */
    val columnMaxWidth = 420.dp
}

/**
 * The picture, round (a person's) or in [shape] (a server's), with its
 * camera badge bottom-right, and the text button under it: both open the
 * picker.
 */
@Composable
internal fun ProfilePicturePicker(
    photo: ImageBitmap?,
    seed: String,
    enabled: Boolean,
    onChoose: () -> Unit,
    /** Add photo or Change photo under it; off where the screen's own words say it (onboarding's Add a photo). */
    caption: Boolean = true,
    shape: Shape = CircleShape,
    /** The button's words before a picture is picked, and after. */
    labels: Pair<Int, Int> = R.string.cloud_profile_add_photo to R.string.cloud_profile_change_photo,
) {
    val colors = HappyTheme.colors
    val text = if (colors.dark) StartSpec.darkText else StartSpec.lightText
    val label = stringResource(if (photo == null) labels.first else labels.second)
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .size(CloudProfileSpec.picture)
                .clickable(enabled = enabled, role = Role.Button, onClick = onChoose)
                .semantics { contentDescription = label }
                .testTag(CloudProfileTags.PICTURE),
        ) {
            when {
                shape == CircleShape -> PersonPicture(photo, seed, CloudProfileSpec.picture)
                photo != null -> Image(photo, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(CloudProfileSpec.picture).clip(shape))
                else -> PlaceholderAvatar(seed, CloudProfileSpec.picture, shape = shape)
            }
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .size(CloudProfileSpec.badge)
                    .clip(CircleShape)
                    .background(colors.surface),
                contentAlignment = Alignment.Center,
            ) {
                androidx.compose.material3.Icon(MaterialSymbols.PhotoCamera, contentDescription = null, tint = colors.text, modifier = Modifier.size(CloudProfileSpec.badgeIcon))
            }
        }
        if (caption) Box(
            Modifier
                .padding(top = CloudProfileSpec.buttonGap)
                .heightIn(min = CloudProfileSpec.buttonHeight)
                .clip(RoundedCornerShape(8.dp))
                .clickable(enabled = enabled, role = Role.Button, onClick = onChoose)
                .testTag(CloudProfileTags.PHOTO)
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, style = happyTextStyle(fontSize = 16, lineHeight = 20, weight = FontWeight.SemiBold), color = text)
        }
    }
}

/** A large field on the gradient: the theme's surface, a little see-through, 18 type. */
@Composable
internal fun CloudField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    tag: String,
    enabled: Boolean,
    keyboard: KeyboardType,
    ime: ImeAction,
    transformation: VisualTransformation = VisualTransformation.None,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.None,
    /** What autofill may offer here: an email address, a one-time code. */
    autofill: ContentType? = null,
    /** The keyboard's action key. */
    onIme: (() -> Unit)? = null,
    /** Extra room to reveal with the field. Null when the frame already anchors the field and status. */
    statusBelow: Dp? = 0.dp,
    /** On the field itself: a focus to ask for. */
    modifier: Modifier = Modifier,
    /** Fixed before what is typed ([HappyTextField]'s prefix): a server name's `@`. */
    prefix: String? = null,
    /** Inside the field at its end ([HappyTextField]'s trailing): a handle reserved's check. */
    trailing: (@Composable () -> Unit)? = null,
    /** [HappyTextField]'s textColor: a reserved handle, faded. */
    textColor: Color = Color.Unspecified,
) {
    Box(Modifier.fillMaxWidth().clearOfFades(statusBelow).clip(RoundedCornerShape(CloudSpec.fieldRadius)).background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))) {
        HappyTextField(
            value = value,
            onValueChange = onChange,
            placeholder = placeholder,
            textStyle = happyTextStyle(fontSize = 18, lineHeight = 24),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 16.dp),
            minHeight = CloudSpec.fieldMinHeight,
            cornerRadius = CloudSpec.fieldRadius,
            singleLine = true,
            enabled = enabled,
            keyboardOptions = KeyboardOptions(capitalization = capitalization, autoCorrectEnabled = false, keyboardType = keyboard, imeAction = ime),
            visualTransformation = transformation,
            prefix = prefix,
            trailing = trailing,
            textColor = textColor,
            keyboardActions = if (onIme == null) KeyboardActions.Default else KeyboardActions(onAny = { onIme() }),
            modifier = modifier.testTag(tag).then(if (autofill == null) Modifier else Modifier.semantics { contentType = autofill }),
        )
    }
}

/** [CloudField] for a name: its own cursor (a prefilled one at the end, as iOS), words capitalized, Done sending it. */
@Composable
private fun CloudNameField(value: TextFieldValue, onChange: (TextFieldValue) -> Unit, enabled: Boolean, onDone: () -> Unit, modifier: Modifier) {
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(CloudSpec.fieldRadius)).background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))) {
        HappyTextField(
            value = value,
            onValueChange = onChange,
            placeholder = stringResource(R.string.team_server_name_placeholder),
            textStyle = happyTextStyle(fontSize = 18, lineHeight = 24),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 16.dp),
            minHeight = CloudSpec.fieldMinHeight,
            cornerRadius = CloudSpec.fieldRadius,
            singleLine = true,
            enabled = enabled,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, autoCorrectEnabled = false, keyboardType = KeyboardType.Text, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
            modifier = modifier.testTag(ServerSignInTags.NAME),
        )
    }
}

/** A note that reads on any part of the gradient: on the fields' surface, in [color] or the secondary text. */
@Composable
internal fun NotePill(text: String, color: Color?) {
    val colors = HappyTheme.colors
    Box(Modifier.clip(RoundedCornerShape(50)).background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)).padding(horizontal = 14.dp, vertical = 8.dp)) {
        Text(text, style = happyTextStyle(fontSize = 14, lineHeight = 18, weight = FontWeight.Medium), color = color ?: colors.textSecondary, textAlign = TextAlign.Center)
    }
}

internal fun cloudFailureText(reason: CloudException.Reason): Int = when (reason) {
    // Create shows a taken name as its availability, with the name.
    CloudException.Reason.Taken -> R.string.cloud_failed
    CloudException.Reason.Invalid -> R.string.cloud_name_rules
    CloudException.Reason.NotFound -> R.string.cloud_failed
    CloudException.Reason.SignInRequired -> R.string.team_server_error_sign_in_required
    CloudException.Reason.Unreachable -> R.string.cloud_unreachable
    // The service's own sentence is said where it gave one ([CloudException.error]).
    CloudException.Reason.Failed, CloudException.Reason.Limit -> R.string.cloud_failed
}

/** [cloudFailureText] in words; Happy Cloud out of reach says what the network is doing ([networkProblem]). */
@Composable
internal fun cloudFailureMessage(reason: CloudException.Reason): String =
    if (reason == CloudException.Reason.Unreachable) networkProblem(R.string.cloud_unreachable, cloud = true) else stringResource(cloudFailureText(reason))
