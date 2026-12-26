def sub(path, pairs):
    s=open(path).read()
    for a,b in pairs:
        assert s.count(a)==1,(path,s.count(a),a[:80])
        s=s.replace(a,b)
    open(path,'w').write(s)
C='ui/conversation/ConversationScreen.kt'
sub(C,[("                    val cards = homeCards?.takeIf { it.cards.isNotEmpty() }\n                    val cardsWork = state.newWork?.takeIf { !it.bots && !it.choice.privacy.private }\n","                    val cards = homeCards?.takeIf { cards -> state.newWork?.let(cards::over) == true }\n"),
("cardsShowing[0] = cards != null && cardsWork != null\n","cardsShowing[0] = cards != null\n"),
("                    if (cards != null && cardsWork != null) {","                    if (cards != null) {")])
sub('ui/conversation/HomeCardsPanel.kt',[("    val onStart: (HomeCard) -> Unit = {},\n)\n","    val onStart: (HomeCard) -> Unit = {},\n) {\n    /** Whether the cards stand in [work]'s picture's and note's place: a shared task's, on a server with any. */\n    fun over(work: NewWork): Boolean = cards.isNotEmpty() && !work.bots && !work.choice.privacy.private\n}\n"),
("import com.slopus.happy.agent.HomeCard\n","import com.slopus.happy.agent.HomeCard\nimport com.slopus.happy.conversation.NewWork\n")])
sub('ui/conversation/ConversationBar.kt',[("import androidx.compose.ui.draw.shadow\n",""),("import androidx.compose.foundation.shape.CircleShape\n","")])
M='ui/messaging/MessagingRoutes.kt'
sub(M,[("    val messageId: String? = null,\n    /** Words written elsewhere (the New Tab page), sent here once as the page opens, as its composer would. */\n    val send: String? = null,\n","    val messageId: String? = null,\n"),
("import kotlinx.coroutines.CoroutineScope\n","import com.slopus.happy.ui.conversation.newTabEntry\nimport com.slopus.happy.ui.conversation.openFromNewTab\nimport kotlinx.coroutines.CoroutineScope\n")])
R='ui/conversation/ConversationRoutes.kt'
sub(R,[
("    val messageId: String? = null,\n)\n\n/** The connection's Chief","    val messageId: String? = null,\n    /** New work picked from the New Tab's list ([NewTabRoute]): the keyboard comes up as it opens. */\n    val keyboard: Boolean = false,\n)\n\n/** The connection's Chief"),
("    stickerRoutes(graph, nav)\n    page<com","    newTabRoutes(graph, nav)\n    stickerRoutes(graph, nav)\n    page<com"),
(""" * conversation on top, so going from one to the next never piles them up
 * behind each other; pushed over anything else (home, Settings, a profile),
 * which stays under it.
 */
fun NavHostController.openConversationInPlace(connectionId: String, agentId: String) {
    val current = currentBackStackEntry
    if (current?.destination?.hasRoute<ConversationRoute>() == true) {
        navigate(ConversationRoute(connectionId, agentId)) {
            popUpTo(current.destination.id) { inclusive = true }
        }
    } else {
        navigate(ConversationRoute(connectionId, agentId))
    }
}
""",""" * conversation on top (and of the New Tab's list it was picked from), so
 * going from one to the next never piles them up behind each other; pushed
 * over anything else (home, Settings, a profile), which stays under it.
 */
fun NavHostController.openConversationInPlace(connectionId: String, agentId: String) {
    val replaced = newTabEntry() ?: currentBackStackEntry?.takeIf { it.destination.hasRoute<ConversationRoute>() }
    navigate(ConversationRoute(connectionId, agentId)) {
        if (replaced != null) popUpTo(replaced.destination.id) { inclusive = true }
    }
}
"""),
("""/**
 * A new, empty chat: pushed from home; from a chat it replaces that chat
 * (animated by the NavHost's transition), so Back goes home.
 */""","""/**
 * A new, empty chat at once, without the New Tab's list ([openNewTab]): one
 * with a picture to add, or an agent's draft. Pushed from home; from a chat
 * it replaces that chat (animated by the NavHost's transition), so Back goes home.
 */"""),
("            // The New Tab's list on new work however it is opened: compose, or an empty draft task's own row in\n            // Recent (left unsent, it stays there as \"New Tab\"), which is the same new work and asks the same.\n            newTab = if (route.agentId == null || draft) rememberNewTab(graph, nav, session, entry, route.connectionId) else null,\n","            opensKeyboard = route.keyboard,\n"),
("                    onBack = { nav.popBackStack() },\n                    onDetails = {","                    onBack = { nav.goBack() },\n                    onDetails = {"),
("            wasPrivate[0] = false\n            nav.popBackStack()\n","            wasPrivate[0] = false\n            nav.goBack()\n"),
("    // Pipelines uninstalled for the account: a run's card","    // Its first message on its way, new work is a thread like any other: Back passes the list it was picked from.\n    LaunchedEffect(state.rows.isNotEmpty()) { if (state.rows.isNotEmpty()) nav.newTabEntry()?.passOnBack() }\n    // Pipelines uninstalled for the account: a run's card"),
("import com.slopus.happy.ui.page\n","import com.slopus.happy.ui.goBack\nimport com.slopus.happy.ui.page\nimport com.slopus.happy.ui.passOnBack\n"),
])
sub('ui/call/CallScreenEffect.kt',[("        return nav.popBackStack()\n","        return nav.goBack()\n"),("import com.slopus.happy.ui.conversation.openConversationInPlace\n","import com.slopus.happy.ui.conversation.openConversationInPlace\nimport com.slopus.happy.ui.goBack\n")])
sub('ui/HappyApp.kt',[("onCompose = { go.open(null) { nav.composeConversation(account.id) } }","onCompose = { go.open(null) { nav.openNewTab(account.id) } }"),
("import com.slopus.happy.ui.conversation.composeConversation\n","import com.slopus.happy.ui.conversation.composeConversation\nimport com.slopus.happy.ui.conversation.openNewTab\n")])
sub('ui/RetainedPages.kt',[
("                val entries = nav.backStackEntries.value.filter { it.destination !is NavGraph }.takeLast(2)\n                if (entries.size != 2) return\n","                val entries = listOfNotNull(nav.entryBehind(), nav.currentBackStackEntry)\n                if (entries.size != 2) return\n"),
("retention.seekGesture(nav.backStackEntries.value.filter { it.destination !is NavGraph }.map { it.id }, event.progress, direction)","retention.seekGesture(listOfNotNull(nav.entryBehind(), nav.currentBackStackEntry).map { it.id }, event.progress, direction)"),
("                nav.popBackStack()\n","                nav.goBack()\n"),
("/** Back is enabled synchronously with","""private const val PASSED_ON_BACK = "back.passed"

/** Back from the page over this one goes to what is under this one, which leaves the stack with it: a list whose pick is done. */
internal fun NavBackStackEntry.passOnBack() { savedStateHandle[PASSED_ON_BACK] = true }

private val NavBackStackEntry.passedOnBack: Boolean get() = savedStateHandle.get<Boolean>(PASSED_ON_BACK) == true

/** Where Back goes from the page on top: the one under it, past any that [passOnBack]; null at the bottom. */
private fun NavHostController.entryBehind(): NavBackStackEntry? {
    val under = backStackEntries.value.filter { it.destination !is NavGraph }.dropLast(1)
    return under.lastOrNull { !it.passedOnBack }
}

/** Back, by the toolbar, the system or its gesture: to [entryBehind]. */
internal fun NavHostController.goBack(): Boolean {
    val passed = previousBackStackEntry?.takeIf { it.destination !is NavGraph && it.passedOnBack } ?: return popBackStack()
    return popBackStack(passed.destination.id, inclusive = true)
}

/** Back is enabled synchronously with"""),
])
