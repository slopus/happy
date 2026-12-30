package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.withResumed
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.Place
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudList
import com.slopus.happy.connection.CloudLists
import com.slopus.happy.connection.CloudMembership
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.Landed
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.ToastTone
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale
import com.slopus.happy.ui.start.ComputerRoute
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.NobodySignedIn
import com.slopus.happy.ui.start.SPIN_MILLIS
import com.slopus.happy.ui.start.SecondaryWay
import com.slopus.happy.ui.start.StartBar
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.StartGroup
import com.slopus.happy.ui.start.StartMenuItems
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.start.StartWay
import com.slopus.happy.ui.start.createFromHere
import com.slopus.happy.ui.start.enterAny
import com.slopus.happy.ui.start.heroText
import com.slopus.happy.ui.start.isFirstStep
import com.slopus.happy.ui.start.landFrom
import com.slopus.happy.ui.start.rememberWait
import com.slopus.happy.ui.start.signIn
import com.slopus.happy.ui.start.startMenu
import com.slopus.happy.ui.start.under
import com.slopus.happy.ui.start.welcomeScan
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Your servers' lists, each account's as it was last read. It opens with
 * the lists already read ([take]) and reads them again quietly: a list its
 * card has already is worth more than a failure to read it again.
 */
internal class ServersModel(private val account: CloudAccount) : ViewModel() {
    private class Card {
        var home by mutableStateOf<CloudHome?>(null)
        var failed by mutableStateOf<CloudException.Reason?>(null)
        var reading: Job? = null
    }

    private val cards = mutableStateMapOf<String, Card>()
    private var taken: Landed? = null
    /** What it opened with is on screen: only what couldn't be read is asked for again. */
    private var fresh = false

    fun home(profile: CloudProfile): CloudHome? = cards[profile.me.id]?.home

    /** Why [profile]'s card has no servers; null with some, or while they are first read. */
    fun failed(profile: CloudProfile): CloudException.Reason? = cards[profile.me.id]?.failed

    /** Every account's list was read and has no server: one on its way, failed or signed out is never taken for it. */
    fun allEmpty(profiles: List<CloudProfile>) = profiles.isNotEmpty() && profiles.all { home(it)?.servers?.isEmpty() == true }

    /** What the cards know. */
    val lists: CloudLists get() = CloudLists(cards.mapNotNull { (id, card) -> card.home?.let { id to CloudList.Read(it) } }.toMap())

    /** The lists read before this opened, or for it since. */
    fun take(landed: Landed?) {
        if (landed == null || landed === taken) return
        taken = landed
        fresh = true
        landed.lists.answers.forEach(::show)
    }

    fun show(id: String, list: CloudList) {
        val card = cards.getOrPut(id) { Card() }
        when (list) {
            is CloudList.Read -> {
                card.home = list.home
                card.failed = null
            }
            is CloudList.Unread -> if (card.home == null) card.failed = list.reason
        }
    }

    fun read(profile: CloudProfile) {
        if (!profile.signedIn) return
        val card = cards.getOrPut(profile.me.id) { Card() }
        if (card.reading?.isActive == true) return
        card.reading = viewModelScope.launch { show(profile.me.id, account.list(profile, READ_MILLIS)) }
    }

    /** Try Again: the card spins until it is answered, by this read and no earlier one. */
    fun retry(profile: CloudProfile) {
        cards[profile.me.id]?.run {
            reading?.cancel()
            reading = null
            failed = null
        }
        read(profile)
    }

    /** The screen is on top: again, or for the first time. */
    fun appeared(profiles: List<CloudProfile>) {
        val opened = fresh
        fresh = false
        profiles.filter { !opened || home(it) == null }.forEach(::read)
    }

    /** False for an account signed in since. */
    fun knows(profile: CloudProfile) = profile.me.id in cards

    companion object {
        /** While every list is empty: Happy Desktop may be making the first server. */
        const val DISCOVERY_MILLIS = 5_000L
        private const val READ_MILLIS = 30_000L
    }
}

/**
 * Your servers ([ServersScreen]): where someone signed in goes while any of
 * their accounts has a server, or a list couldn't be read
 * ([com.slopus.happy.connection.OnboardingPlace]). Only a tap opens or makes
 * a server, on a page of its own ([CloudSetupRoute]), and what a read
 * answers changes the cards, never the screen.
 */
@Composable
internal fun Servers(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry) {
    PortraitOnPhone()
    val account = graph.cloudAccount ?: return
    val scope = rememberCoroutineScope()
    val first = remember(entry.id) { nav.isFirstStep(graph, entry) }
    val close = remember(entry.id) { if (nav.under(entry) != null) ({ nav.popBackStack(); Unit }) else null }
    val locked by account.locked.collectAsStateWithLifecycle()
    if (locked) return CloudFrame(
        title = stringResource(R.string.account_unlock_failed_title),
        onBack = close,
        body = stringResource(R.string.account_unlock_failed_body),
        primary = CloudAction(stringResource(R.string.common_retry), { scope.launch { account.restore() } }),
    )
    val model = viewModel { ServersModel(account).apply { take(graph.landed.value) } }
    val landed by graph.landed.collectAsStateWithLifecycle()
    LaunchedEffect(landed) { model.take(landed) }
    val profiles by account.profiles.collectAsStateWithLifecycle()
    val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val add = LocalAddFlow.current
    val context = LocalContext.current
    val waiting = rememberWait(nav, entry)
    var failed by remember { mutableStateOf<CloudException.Reason?>(null) }
    val signOut = rememberCloudSignOut(graph) {
        // Nobody left is [NobodySignedIn]'s. Accounts left with nothing belong on the computer's screen.
        val left = account.profiles.value
        if (left.isNotEmpty() && OnboardingPlace.of(left, model.lists) == OnboardingPlace.Computer) nav.landFrom(entry, graph, Landed(OnboardingPlace.Computer, model.lists))
    }
    if (profiles.isEmpty() && !signOut.working) NobodySignedIn(graph, nav, entry)
    LaunchedEffect(entry.id, model) {
        entry.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            model.appeared(account.profiles.value)
            launch { account.profiles.collect { all -> all.filterNot(model::knows).forEach(model::read) } }
            while (true) {
                delay(ServersModel.DISCOVERY_MILLIS)
                if (!waiting.on && model.allEmpty(account.profiles.value)) account.profiles.value.forEach(model::read)
            }
        }
    }
    CloudStepShown(graph, account, OnboardingStep.Servers)

    val open = { owner: CloudProfile, home: CloudHome, server: CloudServer? ->
        Analytics.control(if (server == null) Control.ServersCreate else Control.ServersOpen)
        nav.beginSetup(graph, context, entry, owner, home, server)
    }
    val createHere = { owner: CloudProfile ->
        failed = null
        val home = model.home(owner)
        when {
            !owner.signedIn -> nav.signIn(graph)
            home != null -> open(owner, home, null)
            else -> waiting.launch(scope) {
                val list = account.list(owner, SPIN_MILLIS)
                model.show(owner.me.id, list)
                entry.lifecycle.withResumed {
                    when {
                        list is CloudList.Read -> open(owner, list.home, null)
                        (list as CloudList.Unread).reason == CloudException.Reason.SignInRequired -> { nav.signIn(graph); true }
                        else -> { failed = list.reason; false }
                    }
                }
            }
        }
        Unit
    }
    BackHandler(enabled = waiting.on) {}
    ServersScreen(
        profiles = profiles,
        home = model::home,
        failed = model::failed,
        here = remember(connections) { connections.filterNot { it.signInRequired }.mapNotNull { it.membership }.toSet() },
        image = account::image,
        busy = add?.isLoading == true || waiting.on || signOut.working,
        onDesktop = {
            Analytics.control(Control.Open, Place.step(OnboardingStep.InstallDesktop))
            // Not singleTop: this page may itself be a computer's ([becameServers]). A second tap comes from under the first's.
            if (nav.currentBackStackEntry?.id == entry.id) nav.navigate(ComputerRoute(signedIn = true, known = model.lists.servers.toList()))
        },
        createHere = StartWay(
            stringResource(createFromHere(LocalConfiguration.current)), { profiles.firstOrNull()?.let(createHere) }, loading = waiting.on,
            accounts = if (profiles.size < 2) emptyList() else profiles.filter { it.signedIn }.map { accountLabel(it, profiles) to { createHere(it) } },
        ),
        onOpen = { owner, home, server -> open(owner, home, server) },
        onRetry = model::retry,
        onSignIn = { nav.signIn(graph) },
        onSignOut = { signOut.ask(it, accountLabel(it, profiles)) },
        menu = startMenu(
            graph, nav,
            onEnterLink = add?.let { { graph.welcomeScan(Control.ServersPasteLink) { it.enterAny(nav) } } },
            onAddAccount = { nav.signIn(graph) },
        ),
        onClose = close?.takeIf { first }?.let { { if (!waiting.on) it() } },
        notice = (failed?.let { cloudFailureMessage(it) } ?: if (signOut.failed) stringResource(R.string.errors_try_again) else null)
            ?.let { CloudNotice(it, { failed = null; signOut.failed = false }) },
    )
}

/**
 * Every account and its servers, iOS's (ServersViewController): the title
 * and its line under the bar, then a card for each account, scrolling over
 * two ways to one more server, which stay where the first screen's and the
 * computer's buttons are ([com.slopus.happy.ui.start.HeroStep]) and never
 * change their words or their look. A card has its account's name, email and
 * Sign out, then its servers or what its read is doing. With no server
 * anywhere the line about opening one goes.
 */
@Composable
internal fun ServersScreen(
    profiles: List<CloudProfile>,
    home: (CloudProfile) -> CloudHome?,
    failed: (CloudProfile) -> CloudException.Reason?,
    here: Set<CloudMembership>,
    image: suspend (CloudProfile, String) -> ByteArray?,
    busy: Boolean,
    onDesktop: () -> Unit,
    /** Create from this phone, asking which account with several. */
    createHere: StartWay,
    onOpen: (CloudProfile, CloudHome, CloudServer) -> Unit,
    onRetry: (CloudProfile) -> Unit,
    onSignIn: () -> Unit,
    onSignOut: (CloudProfile) -> Unit,
    menu: StartMenuItems,
    onClose: (() -> Unit)? = null,
    notice: CloudNotice? = null,
) {
    val ink = cloudInk()
    val scroll = rememberScrollState()
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (HappyTheme.colors.dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize(),
            held = { scroll.isScrollInProgress },
        )
        Column(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout)),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control))
            Column(
                Modifier.weight(1f).fillMaxWidth().fadedEdges(scroll).verticalScroll(scroll).padding(horizontal = CloudSpec.sidePadding).widthIn(max = CloudSpec.columnMaxWidth)
                    .padding(top = CloudServersSpec.titleTop, bottom = CloudServersSpec.listEnd),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    stringResource(R.string.cloud_servers_title), color = ink, textAlign = TextAlign.Center,
                    style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
                    modifier = Modifier.fillMaxWidth().semantics { heading() }.testTag(CloudTags.TITLE),
                )
                if (profiles.isEmpty() || profiles.any { home(it)?.servers?.isEmpty() != true }) Text(
                    stringResource(R.string.cloud_servers_detail), color = heroText(secondary = true), textAlign = TextAlign.Center,
                    style = StartGallerySpec.body.copy(lineBreak = LineBreak.Heading),
                    modifier = Modifier.padding(top = CloudServersSpec.titleGap).fillMaxWidth(),
                )
                Column(Modifier.padding(top = CloudServersSpec.listTop).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(ServerDirectorySpec.sectionGap)) {
                    profiles.forEach { profile -> key(profile.deployment, profile.me.id) {
                        val title = accountLabel(profile, profiles)
                        val servers = home(profile)
                        val problem = failed(profile)
                        Column(Modifier.fillMaxWidth().testTag("cloud.section.${profile.me.id}").serverCard()) {
                            AccountHeading(profile, title, enabled = !busy, onChoose = null) { onSignOut(profile) }
                            RowDivider(ServerDirectorySpec.inset)
                            when {
                                !profile.signedIn -> SectionRow(
                                    stringResource(R.string.team_server_sign_in_again), Ionicon.ChevronForward, CloudServersSpec.rowChevron, enabled = !busy,
                                    modifier = Modifier.testTag("cloud.signIn.${profile.me.id}"), onClick = onSignIn,
                                )
                                servers == null && problem == null -> Box(Modifier.fillMaxWidth().heightIn(min = ServerDirectorySpec.statusHeight), contentAlignment = Alignment.Center) { Spinner() }
                                servers == null -> SectionRow(
                                    stringResource(R.string.cloud_try_again), Ionicon.Refresh, CloudServersSpec.rowSpinner, message = cloudFailureMessage(problem!!), enabled = !busy,
                                    modifier = Modifier.testTag("cloud.retry.${profile.me.id}"),
                                ) { onRetry(profile) }
                                servers.servers.isEmpty() -> Text(
                                    stringResource(R.string.cloud_no_servers_yet), color = heroText(secondary = true), style = CloudServersSpec.handle,
                                    modifier = Modifier.fillMaxWidth().testTag("cloud.empty.${profile.me.id}").padding(horizontal = ServerDirectorySpec.inset, vertical = 18.dp),
                                )
                                else -> ServerRows(profile, title, servers, here, image, enabled = !busy) { onOpen(profile, servers, it) }
                            }
                        }
                    } }
                }
            }
            StartGroup(Modifier.padding(bottom = StartSpec.cloudBottomPadding)) {
                RoundButton(stringResource(R.string.cloud_create_from_computer), onDesktop, Modifier.testTag(CloudTags.PRIMARY), enabled = !busy)
                SecondaryWay(createHere, ink, enabled = !busy, Modifier.testTag(CloudTags.SECONDARY))
            }
        }
        Box(Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) {
            StartBar(ink, menu, enabled = !busy, onClose = onClose, moreTag = CloudTags.MENU)
        }
        Toast(notice?.text, notice?.onClose ?: {}, tone = notice?.tone ?: ToastTone.Warning)
    }
}

/** What an account goes by among [profiles]. */
internal fun accountLabel(profile: CloudProfile, profiles: List<CloudProfile>): String = with(profile.me) {
    val label = username?.let { "@$it" } ?: email ?: name
    when {
        label == null -> id
        profiles.count { it.me.name == name } > 1 && username == null && email == null -> "$label · ${id.takeLast(8)}"
        else -> label
    }
}

/** Signing an account out of this phone, its servers here with it: asked first ([ask]). */
internal class CloudSignOut {
    var working by mutableStateOf(false)
    var failed by mutableStateOf(false)
    var asking by mutableStateOf<Pair<CloudProfile, String>?>(null)
        private set

    /** [name]: what the account goes by. */
    fun ask(profile: CloudProfile, name: String) {
        failed = false
        asking = profile to name
    }

    fun answered() {
        asking = null
    }
}

/** [after] runs once an account is signed out and what was open here still is. */
@Composable
internal fun rememberCloudSignOut(graph: AppGraph, after: suspend () -> Unit = {}): CloudSignOut {
    val signOut = remember { CloudSignOut() }
    val scope = rememberCoroutineScope()
    val then by rememberUpdatedState(after)
    signOut.asking?.let { (profile, name) ->
        AccountConfirmation(
            title = name,
            message = stringResource(R.string.cloud_account_sign_out_warning),
            action = stringResource(R.string.cloud_account_sign_out),
            dismiss = signOut::answered,
        ) {
            signOut.answered()
            signOut.working = true
            scope.launch {
                try {
                    val open = graph.openAccount.value
                    graph.signOutCloud(profile.me.id).await()
                    if (graph.openAccount.value == open && !graph.closes.value) then()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    signOut.failed = true
                } finally {
                    signOut.working = false
                }
            }
        }
    }
    return signOut
}

/**
 * Which account a pending invite or server sign-in is for, or one more
 * ([onAdd]): the accounts alone, without their servers.
 */
@Composable
internal fun CloudAccounts(
    profiles: List<CloudProfile>,
    busy: Boolean,
    failed: Boolean,
    onChoose: (CloudProfile) -> Unit,
    onAdd: () -> Unit,
    onSignOut: (CloudProfile) -> Unit,
    onBack: (() -> Unit)?,
) {
    var error by remember(failed) { mutableStateOf(failed) }
    CloudFrame(
        title = stringResource(R.string.cloud_accounts),
        bodyMinLines = 1,
        onBack = onBack,
        primary = CloudAction(stringResource(R.string.account_unlock_failed_add), onAdd, enabled = !busy, loading = busy),
        pinActions = true,
        raised = true,
        yieldsHeader = true,
        notice = if (error) CloudNotice(stringResource(R.string.errors_try_again), { error = false }) else null,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(top = ServerDirectorySpec.sectionGap - CloudSpec.gap),
            verticalArrangement = Arrangement.spacedBy(ServerDirectorySpec.headingsGap),
        ) {
            profiles.forEach { profile -> key(profile.deployment, profile.me.id) {
                Column(Modifier.fillMaxWidth().testTag("cloud.section.${profile.me.id}").serverCard()) {
                    AccountHeading(profile, accountLabel(profile, profiles), enabled = !busy, onChoose = { error = false; onChoose(profile) }) { onSignOut(profile) }
                }
            } }
        }
    }
}

/**
 * Your servers' measures. An account and its rows are one card, iOS's (CloudAccountSectionLayout): its
 * heading, then its rows, a hairline between each two, [sectionGap] before the next account's. All of it
 * is [inset] in, so the heading's words start on the rows' pictures' edge and the middle of its ⋮'s
 * [control], which ends at the card's edge, is over their chevrons'.
 */
internal object ServerDirectorySpec {
    val sectionGap = 20.dp
    /** Between accounts' cards with nothing but a heading in them. */
    val headingsGap = 8.dp
    val inset = 16.dp
    val headingHeight = 64.dp
    val headingPadding = 10.dp
    /** A hairline under the heading starts at [inset], one between servers under their names. */
    val rowDivider = inset + CloudServersSpec.rowPicture + CloudServersSpec.rowTextGap
    const val DIVIDER_ALPHA = 0.2f
    /** A row that isn't a server: what the account's read is doing. */
    val statusHeight = 56.dp
    val control = 48.dp
    val controlIcon = 20.dp
    val title = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold)
    val detail = happyTextStyle(fontSize = 14, lineHeight = 20)
}

/** The gradient's ink, the frame's title's. */
@Composable
private fun cloudInk() = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText

/** An account, whole however long (it says whose servers these are), over its servers, or with [onChoose] what picks it. Its ⋮ is quieter than the rows under them. */
@Composable
private fun AccountHeading(profile: CloudProfile, title: String, enabled: Boolean, onChoose: (() -> Unit)?, onSignOut: () -> Unit) {
    val ink = cloudInk()
    val quiet = ink.copy(alpha = StartSpec.SECONDARY_ALPHA)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(
            Modifier.weight(1f).heightIn(min = ServerDirectorySpec.headingHeight)
                .then(
                    if (onChoose != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onChoose)
                    else Modifier.semantics(mergeDescendants = true) { heading() },
                )
                .testTag("cloud.account.${profile.me.id}")
                .padding(start = ServerDirectorySpec.inset, top = ServerDirectorySpec.headingPadding, bottom = ServerDirectorySpec.headingPadding),
            verticalArrangement = Arrangement.Center,
        ) {
            Text(title, color = ink, style = ServerDirectorySpec.title)
            val detail = if (onChoose != null && !profile.signedIn) stringResource(R.string.team_server_sign_in_again) else profile.me.email?.takeUnless { it == title }
            if (detail != null) Text(detail, color = quiet, style = ServerDirectorySpec.detail)
        }
        Box {
            var open by remember { mutableStateOf(false) }
            HeadingControl(Ionicon.EllipsisVertical, ServerDirectorySpec.controlIcon, "${stringResource(R.string.start_more)}, $title", quiet, enabled, Modifier.testTag("cloud.account.menu.${profile.me.id}")) { open = true }
            HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                HappyMenuSection(title)
                HappyMenuItem(label = stringResource(R.string.cloud_account_sign_out), onClick = { open = false; onSignOut() })
            }
        }
    }
}

@Composable
private fun HeadingControl(icon: Ionicon, size: Dp, description: String, tint: Color, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier.size(ServerDirectorySpec.control).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, size, tint) }
}

/** A hairline between two rows of a card, from [start] to its end. */
@Composable
private fun RowDivider(start: Dp) = Box(
    Modifier.padding(start = start).fillMaxWidth().height(hairline()).background(cloudInk().copy(alpha = ServerDirectorySpec.DIVIDER_ALPHA)),
)

/** What stands in an account's servers' place: a row of its card, the whole of it one tap that does [action]. */
@Composable
private fun SectionRow(action: String, icon: Ionicon, iconSize: Dp, enabled: Boolean, modifier: Modifier, message: String? = null, onClick: () -> Unit) {
    val ink = cloudInk()
    Row(
        modifier.fillMaxWidth().heightIn(min = ServerDirectorySpec.statusHeight)
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = action, onClick = onClick)
            .padding(horizontal = ServerDirectorySpec.inset, vertical = CloudServersSpec.rowPadding),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(CloudServersSpec.rowTextGap),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (message != null) Text(message, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), style = CloudServersSpec.handle)
            Text(action, color = ink, style = CloudServersSpec.name)
        }
        Box(Modifier.width(CloudServersSpec.rowTrailing), contentAlignment = Alignment.Center) {
            Icon(icon, iconSize, ink.copy(alpha = CloudServersSpec.CHEVRON_ALPHA), Modifier.wrapContentWidth(unbounded = true))
        }
    }
}

/** An account's servers, each opened as that account and read by TalkBack with it. */
@Composable
private fun ServerRows(profile: CloudProfile, owner: String, home: CloudHome, here: Set<CloudMembership>, image: suspend (CloudProfile, String) -> ByteArray?, enabled: Boolean, onOpen: (CloudServer) -> Unit) {
    val rows = remember(home, here) {
        home.servers.sortedWith(compareBy({ !it.onboardingChatOpen }, { !it.isPrivate }, { profile.membership(it.id) !in here }))
    }
    Column {
        rows.forEachIndexed { index, server -> key(profile.membership(server.id)) {
            if (index > 0) RowDivider(ServerDirectorySpec.rowDivider)
            Box(Modifier.testTag("cloud.row.${profile.me.id}.${server.id}")) {
                ServerRow(server, opening = false, enabled, image = { image(profile, it) }, ink = cloudInk(), owner = owner, grouped = true) {
                    onOpen(server)
                }
            }
        } }
    }
}

/** Native Material confirmation. Destructive actions are always named and require an explicit tap. */
@Composable
private fun AccountConfirmation(title: String, message: String, action: String, dismiss: () -> Unit, accept: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = { TextButton(onClick = accept) { Text(action) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
