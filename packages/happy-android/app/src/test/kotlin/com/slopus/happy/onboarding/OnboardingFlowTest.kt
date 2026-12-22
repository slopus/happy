package com.slopus.happy.onboarding

import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/** The onboarding flow's transitions: what the server answers and the person does, and where each goes. */
class OnboardingFlowTest {
    private fun gate(id: String, kind: Kind, status: Status = Status.Open, requirement: Requirement = Requirement.Optional) =
        OnboardingGate(id, Scope.Member, requirement, status, kind = kind)

    private val profile = gate("profile", Kind.Profile)
    private val inference = gate("inference", Kind.Inference(emptyList(), freeModel = false))
    private val walk = CloudOnboarding(false, gates = listOf(profile, inference))
    private val nothingLeft = CloudOnboarding(false, gates = listOf(profile.copy(status = Status.Done)))
    private val finished = CloudOnboarding(true, gates = listOf(profile.copy(status = Status.Done), inference.copy(status = Status.Done)))

    private fun run(flow: OnboardingFlow, vararg events: Event): Next = events.fold(Next(flow)) { next, event -> step(next.flow, event).let { Next(it.flow, it.complete ?: next.complete) } }

    @Test
    fun aStepKeptOnThePhoneCoversHomeThenOpensOverItAndTheCoverGoesOnceItIsInPlace() {
        val opened = step(OnboardingFlow(onboarding = walk), Event.Opened()).flow
        assertTrue(opened.covered)
        // Not over another screen: only over home.
        assertEquals(Screen.Away, opened.screen)
        val walking = step(opened, Event.Shown(Top.Home)).flow
        assertEquals(Screen.Walking, walking.screen)
        assertEquals("profile", walking.plan?.current?.id)
        val shown = run(walking, Event.Shown(Top.Walk), Event.Settled).flow
        assertFalse(shown.covered)
        assertEquals(Screen.Walking, shown.screen)
    }

    @Test
    fun nothingKeptMeansNoCoverAndTheWalkOpensOnceRead() {
        val opened = run(OnboardingFlow(), Event.Opened(), Event.Shown(Top.Home)).flow
        assertFalse(opened.covered)
        assertEquals(Screen.Away, opened.screen)
        assertEquals(Screen.Walking, step(opened, Event.Read(walk)).flow.screen)
    }

    /**
     * Launched into a walk left under way: home is covered before the gates
     * are read, the step comes up under the cover, and the walk is kept
     * until it has landed (iOS's testALaunchIntoAWalkUnderWayCoversHomeUntilTheStepIsOverIt).
     */
    @Test
    fun aLaunchIntoAWalkUnderWayCoversHomeUntilTheStepIsOverIt() {
        assertEquals("nothing read: the mark stays as it is", null, OnboardingFlow().walks)
        val opened = run(OnboardingFlow(), Event.Opened(resumed = true), Event.Shown(Top.Home)).flow
        assertTrue(opened.covered)
        assertEquals(Screen.Away, opened.screen)
        assertEquals(null, opened.walks)
        val read = step(opened, Event.Read(CloudOnboarding(false, gates = listOf(profile)))).flow
        assertEquals(Screen.Walking, read.screen)
        assertTrue(read.covered)
        assertEquals(true, read.walks)
        val shown = run(read, Event.Shown(Top.Walk), Event.Settled).flow
        assertFalse(shown.covered)
        val finishing = step(shown, Event.Leave("profile"))
        val ticket = (finishing.flow.screen as Screen.Finishing).ticket
        assertEquals("finishing still walks", true, finishing.flow.walks)
        val landing = step(finishing.flow, Event.Completed(ticket, "chief")).flow
        assertEquals(false, landing.walks)
        assertEquals(false, step(landing, Event.Landed).flow.walks)
    }

    /** The server says nothing is left: the cover goes and so does the mark. */
    @Test
    fun aLaunchIntoAWalkFinishedElsewhereGoesHome() {
        val read = run(OnboardingFlow(), Event.Opened(resumed = true), Event.Shown(Top.Home), Event.Read(finished)).flow
        assertEquals(Screen.Away, read.screen)
        assertFalse(read.covered)
        assertEquals(false, read.walks)
    }

    /** Read before home opened (an older server's kept answer): what was read decides, not the mark. */
    @Test
    fun theGatesReadOutweighTheMark() {
        assertFalse(step(OnboardingFlow(onboarding = finished), Event.Opened(resumed = true)).flow.covered)
        assertFalse(step(OnboardingFlow(), Event.Opened()).flow.covered)
    }

    /** The walk closed onto home with ✕ is still under way for the next launch: the mark is left as it is. */
    @Test
    fun anExitKeepsTheWalkForTheNextLaunch() {
        val walking = run(OnboardingFlow(onboarding = walk), Event.Opened(), Event.Shown(Top.Home)).flow
        assertEquals(true, walking.walks)
        assertEquals(null, step(walking, Event.Exit).flow.walks)
    }

    @Test
    fun walkingToTheEndCompletesAndAJoinLandsInTheChiefOfStaff() {
        val walking = run(OnboardingFlow(onboarding = walk), Event.Opened(joined = true), Event.Shown(Top.Home), Event.Shown(Top.Walk)).flow
        val second = step(walking, Event.Leave("profile")).flow
        assertEquals("inference", second.plan?.current?.id)
        val finishing = step(second, Event.Leave("inference"))
        val screen = finishing.flow.screen as Screen.Finishing
        assertEquals(Complete(screen.ticket), finishing.complete)
        assertTrue(finishing.flow.walking)
        // The last step stays on screen while the server answers.
        assertEquals("inference", finishing.flow.plan?.current?.id)
        // Nothing moves it meanwhile.
        assertEquals(finishing.flow, run(finishing.flow, Event.Exit, Event.Leave("inference")).flow)
        val landing = step(finishing.flow, Event.Completed(screen.ticket, "chief")).flow
        assertEquals(Screen.Landing("chief"), landing.screen)
        assertFalse(landing.joined)
        val landed = run(landing, Event.Landed, Event.Read(finished), Event.Shown(Top.Other)).flow
        assertEquals(Screen.Away, landed.screen)
    }

    @Test
    fun anAnswerNobodyWaitsForChangesNothing() {
        val finishing = run(OnboardingFlow(onboarding = walk), Event.Opened(), Event.Shown(Top.Home), Event.Leave("profile"), Event.Leave("inference")).flow
        val ticket = (finishing.screen as Screen.Finishing).ticket
        assertEquals(finishing, step(finishing, Event.Completed(ticket - 1, "chief")).flow)
        assertEquals(finishing, step(finishing, Event.Landed).flow)
        // Answered: the next answer to the same ticket is late.
        val done = step(finishing, Event.Completed(ticket, null)).flow
        assertEquals(Screen.Away, done.screen)
        assertEquals(done, step(done, Event.Completed(ticket, "chief")).flow)
    }

    @Test
    fun aWalkThatLeftAStepLandsButAQuietCompletionNeverDoes() {
        val walked = run(OnboardingFlow(onboarding = CloudOnboarding(false, gates = listOf(profile))), Event.Opened(), Event.Shown(Top.Home), Event.Leave("profile"))
        assertTrue(walked.flow.screen is Screen.Finishing)
        val quiet = run(OnboardingFlow(onboarding = nothingLeft), Event.Opened(), Event.Shown(Top.Home))
        val ticket = quiet.complete!!.ticket
        assertEquals(Screen.Away, step(quiet.flow, Event.Completed(ticket, "chief")).flow.screen)
    }

    @Test
    fun saveAndExitPutsTheWalkAwayUntilAStepBlocks() {
        val walking = run(OnboardingFlow(onboarding = walk), Event.Opened(), Event.Shown(Top.Home), Event.Shown(Top.Walk)).flow
        val away = step(walking, Event.Exit).flow
        assertEquals(Screen.Away, away.screen)
        assertTrue(away.later)
        assertEquals(Screen.Away, run(away, Event.Shown(Top.Home), Event.Read(walk)).flow.screen)
        val blocking = walk.copy(gates = listOf(profile, inference.copy(requirement = Requirement.Required, blocking = true)))
        val resumed = run(away, Event.Shown(Top.Home), Event.Read(blocking)).flow
        assertEquals(Screen.Walking, resumed.screen)
        // ✕ while a step blocks closes the walk onto home too, and home stays until the server is opened again.
        val closed = step(resumed, Event.Exit).flow
        assertEquals(Screen.Away, closed.screen)
        assertTrue(closed.closed)
        assertEquals(Screen.Away, run(closed, Event.Shown(Top.Home), Event.Read(blocking), Event.Settled).flow.screen)
        assertEquals(Screen.Walking, run(closed, Event.Opened(), Event.Shown(Top.Home)).flow.screen)
    }

    @Test
    fun aLateContinueCannotPassAnotherStep() {
        val first = run(OnboardingFlow(onboarding = walk), Event.Shown(Top.Home)).flow
        assertEquals(first, step(first, Event.Leave("inference")).flow)
    }

    /** Steve's report: ✕ on a required Connect your AI, then the server again, must show that step, not a finished onboarding. */
    @Test
    fun reenteringAServerWhoseRequiredStepIsStillOpenShowsThatStep() {
        val required = inference.copy(requirement = Requirement.Required, blocking = true)
        val blocked = walk.copy(gates = listOf(profile, required))
        val walking = run(OnboardingFlow(onboarding = blocked), Event.Opened(joined = true), Event.Shown(Top.Home), Event.Shown(Top.Walk), Event.Settled, Event.Leave("profile")).flow
        assertEquals("inference", walking.pinned)
        val closed = run(walking, Event.Exit, Event.Shown(Top.Home), Event.Read(blocked))
        assertEquals(Screen.Away, closed.flow.screen)
        assertFalse(closed.flow.covered)
        assertEquals(null, closed.complete)
        val reentered = run(closed.flow, Event.Shown(Top.Other), Event.Opened(), Event.Shown(Top.Home))
        assertEquals(Screen.Walking, reentered.flow.screen)
        assertEquals("inference", reentered.flow.pinned)
        assertTrue(reentered.flow.covered)
        assertEquals(null, reentered.complete)
    }

    @Test
    fun saveAndExitDoesNotLandLaterOrPinTheOldStepInFrontOfANewBlocker() {
        val saved = run(OnboardingFlow(onboarding = walk), Event.Opened(joined = true), Event.Shown(Top.Home), Event.Exit).flow
        assertFalse(saved.covered)
        assertEquals(Screen.Away, step(saved, Event.Read(finished)).flow.screen)
        val blocker = inference.copy(blocking = true)
        val blocked = walk.copy(gates = listOf(profile.copy(status = Status.Done), blocker))
        assertEquals("inference", step(saved, Event.Read(blocked)).flow.pinned)
    }

    @Test
    fun aBlockerResolvedWhileAwayDoesNotReopenAsAPinnedStep() {
        val blocking = walk.copy(gates = listOf(profile.copy(blocking = true)))
        val left = run(OnboardingFlow(onboarding = blocking), Event.Shown(Top.Home), Event.Exit).flow
        assertEquals(Screen.Away, left.screen)
        assertTrue(left.closed)
        val reopened = run(left, Event.Shown(Top.Other), Event.Read(finished), Event.Opened(), Event.Shown(Top.Home)).flow
        assertEquals(Screen.Away, reopened.screen)
        assertFalse(reopened.walking)
        assertFalse(reopened.covered)
    }

    @Test
    fun aJoinWithNothingToWalkLandsUnderTheCover() {
        val landing = run(OnboardingFlow(onboarding = nothingLeft), Event.Opened(joined = true), Event.Shown(Top.Home))
        val screen = landing.flow.screen as Screen.Finishing
        assertFalse(landing.flow.walking)
        assertTrue(landing.flow.covered)
        // The cover waits for the landing, which always answers.
        assertTrue(step(landing.flow, Event.Settled).flow.covered)
        val home = step(landing.flow, Event.Completed(screen.ticket, null)).flow
        assertEquals(Screen.Away, home.screen)
        assertFalse(home.covered)
        val chief = step(landing.flow, Event.Completed(screen.ticket, "chief")).flow
        assertTrue(chief.covered)
        // Covered until the conversation is in place.
        assertTrue(run(chief, Event.Landed, Event.Shown(Top.Other)).flow.covered)
        assertFalse(run(chief, Event.Landed, Event.Shown(Top.Other), Event.Settled).flow.covered)
    }

    @Test
    fun withNothingAPhoneShowsLeftItIsCompletedOnceQuietly() {
        val quiet = run(OnboardingFlow(onboarding = nothingLeft), Event.Opened(), Event.Shown(Top.Home))
        assertEquals(Screen.Away, quiet.flow.screen)
        assertEquals(Complete(1), quiet.complete)
        val again = run(quiet.flow, Event.Read(nothingLeft), Event.Shown(Top.Other), Event.Shown(Top.Home), Event.Opened())
        assertTrue(again.complete == null)
        // Finished, or a server without gates: nothing to complete.
        assertTrue(run(OnboardingFlow(onboarding = finished), Event.Opened(), Event.Shown(Top.Home)).complete == null)
        assertTrue(run(OnboardingFlow(onboarding = CloudOnboarding(true, legacy = true)), Event.Opened(joined = true), Event.Shown(Top.Home)).complete == null)
    }

    @Test
    fun theStackFollowsTheScreen() {
        val walking = run(OnboardingFlow(onboarding = walk), Event.Opened(), Event.Shown(Top.Home), Event.Shown(Top.Walk)).flow
        // The walk gone from under the person (another screen replaced it): still walking, put back over home.
        assertEquals(Screen.Walking, run(walking, Event.Shown(Top.Other), Event.Shown(Top.Home)).flow.screen)
        // A walk restored on top with a step to show is the walk; with none, it is taken down.
        assertEquals(Screen.Walking, run(OnboardingFlow(onboarding = walk), Event.Shown(Top.Walk)).flow.screen)
        assertEquals(Screen.Away, run(OnboardingFlow(onboarding = finished), Event.Shown(Top.Walk)).flow.screen)
    }

    /**
     * Any order of answers and taps: a wait is always one ticket, a late
     * answer never moves anything, every Complete is answered by leaving
     * Finishing, and there is never a walk without an answer to walk.
     */
    @Test
    fun randomWalksKeepTheRules() {
        val answers = listOf(walk, nothingLeft, finished, walk.copy(gates = listOf(inference.copy(requirement = Requirement.Required, blocking = true))))
        repeat(500) { seed ->
            val random = Random(seed)
            var flow = OnboardingFlow(onboarding = answers.random(random).takeIf { random.nextBoolean() })
            val pending = mutableListOf<Int>()
            repeat(60) {
                val event = when (random.nextInt(9)) {
                    0 -> Event.Opened(random.nextBoolean(), random.nextBoolean())
                    1 -> Event.Read(answers.random(random))
                    2 -> Event.Shown(Top.entries.random(random))
                    3 -> Event.Leave(flow.plan?.current?.id ?: "profile")
                    4 -> Event.Exit
                    5 -> Event.Completed(pending.randomOrNull(random) ?: random.nextInt(5), if (random.nextBoolean()) "chief" else null)
                    6 -> Event.Landed
                    else -> Event.Settled
                }
                val next = step(flow, event)
                val waiting = (flow.screen as? Screen.Finishing)?.ticket
                if (event is Event.Completed) {
                    if (event.ticket == waiting) assertTrue(next.flow.screen !is Screen.Finishing)
                    else assertEquals(flow, next.flow)
                }
                next.complete?.let { effect ->
                    assertTrue(effect.ticket !in pending)
                    pending += effect.ticket
                }
                if (next.flow.screen == Screen.Walking) assertNotEquals(null, next.flow.plan?.current)
                flow = next.flow
            }
        }
    }

    /** Finished but for the Chief of Staff's first prompt, which nothing sent yet. */
    private val chiefOwed = finished.copy(chiefOfStaff = CloudOnboarding.ChiefOfStaff("chief", canTalk = true, started = false))

    /** Every screen of [events] from [flow], each checked by [each]. */
    private fun each(flow: OnboardingFlow, events: List<Event>, each: (OnboardingFlow) -> Unit): Next =
        events.fold(Next(flow)) { next, event -> step(next.flow, event).let { Next(it.flow, it.complete ?: next.complete) }.also { each(it.flow) } }

    /** Covered over home, never the intro page or home itself, until the landing. */
    private val underTheChat = { flow: OnboardingFlow ->
        assertTrue("home showed: $flow", flow.covered)
        assertFalse("the intro showed: $flow", flow.stepping)
    }

    /**
     * Opened from its onboarding chat (Kirill, 2026-12-19: "literally flickers to chief of staff screen"): the chat's
     * gradient over home from its first frame, through every read and settle, until the Chief of Staff's
     * conversation is under it; only then does it go (iOS OnboardingPresenter.chatted).
     */
    @Test
    fun fromTheChatHomeStaysCoveredUntilTheChiefOfStaffIsThere() {
        // The network's Opened, then home's own as the server opens: nothing read yet.
        val opened = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Opened()).flow
        assertTrue(opened.chatted)
        assertTrue(opened.covered)
        // The bounded waits for a step don't take it off, nor do re-reads, the server's onboarding.updated included.
        val finishing = each(opened, listOf(Event.Shown(Top.Home), Event.Settled, Event.Read(nothingLeft), Event.Settled, Event.Read(nothingLeft), Event.Settled), underTheChat)
        val ticket = (finishing.flow.screen as Screen.Finishing).ticket
        assertEquals(Complete(ticket), finishing.complete)
        val landing = each(finishing.flow, listOf(Event.Completed(ticket, "chief"), Event.Settled, Event.Shown(Top.Home)), underTheChat).flow
        assertEquals(Screen.Landing("chief"), landing.screen)
        // Pushed under it: then it goes.
        val landed = run(landing, Event.Shown(Top.Other), Event.Landed).flow
        assertFalse(landed.chatted)
        assertTrue("still over it as it is drawn", landed.covered)
        assertFalse(step(landed, Event.Settled).flow.covered)
    }

    /** From the chat with the first prompt owed: it goes at once, no intro page; the landing follows under the cover. */
    @Test
    fun fromTheChatAnOwedFirstPromptGoesWithoutTheIntro() {
        val opened = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Read(nothingLeft)).flow
        val ticket = (opened.screen as Screen.Finishing).ticket
        // An older answer than the chat's end: the server finished without starting it.
        val intro = step(opened, Event.Completed(ticket, "chief", intro = true)).flow
        assertEquals(Screen.Intro, intro.screen)
        assertTrue(intro.startsChief)
        underTheChat(intro)
        // Nothing takes it away while the prompt goes: not a settle, not a re-read, not the cap.
        val sending = each(intro, listOf(Event.Settled, Event.Read(chiefOwed), Event.Settled), underTheChat).flow
        assertTrue(sending.startsChief)
        val landing = step(sending, Event.Started("chief")).flow
        assertEquals(Screen.Landing("chief"), landing.screen)
        underTheChat(landing)
        assertFalse(run(landing, Event.Shown(Top.Other), Event.Landed, Event.Settled).flow.covered)
        // Finished here before the chat's server opened: the same, from the first read.
        val read = run(OnboardingFlow(), Event.Opened(chatted = true), Event.Shown(Top.Home), Event.Read(chiefOwed)).flow
        assertEquals(Screen.Intro, read.screen)
        assertTrue(read.startsChief)
        underTheChat(read)
    }

    /** The first prompt didn't go: the intro, with its Start, comes in under the cover, which then goes. */
    @Test
    fun fromTheChatAFailedFirstPromptShowsTheIntro() {
        val starting = run(OnboardingFlow(), Event.Opened(chatted = true), Event.Shown(Top.Home), Event.Read(chiefOwed)).flow
        val failed = step(starting, Event.Unchat).flow
        assertEquals(Screen.Intro, failed.screen)
        assertFalse(failed.startsChief)
        assertTrue("the intro is a page to show", failed.stepping)
        assertTrue("cut in under the cover", failed.covered)
        assertFalse(run(failed, Event.Shown(Top.Walk), Event.Settled).flow.covered)
    }

    /** A step still owed after the chat shows as ever, the cover going once it is over home. */
    @Test
    fun fromTheChatAStepStillOwedShows() {
        val walking = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Read(walk)).flow
        assertEquals(Screen.Walking, walking.screen)
        assertTrue(walking.covered)
        assertFalse(run(walking, Event.Shown(Top.Walk), Event.Settled).flow.covered)
    }

    /** 10 s on (the platform's timer), the cover goes whatever happens; an answer still awaited holds it until it comes. */
    @Test
    fun fromTheChatTheCoverGoesAtItsLimit() {
        val unread = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Settled).flow
        assertTrue(unread.covered)
        val home = step(unread, Event.Unchat).flow
        assertFalse(home.covered)
        assertFalse(home.chatted)
        val finishing = run(unread, Event.Read(nothingLeft), Event.Unchat).flow
        assertTrue(finishing.screen is Screen.Finishing)
        assertTrue("completing: held for its answer, bounded on its own", finishing.covered)
        val answered = step(finishing, Event.Completed((finishing.screen as Screen.Finishing).ticket, null)).flow
        assertFalse(answered.covered)
        // Nothing to land in: the cover goes with the answer.
        val nothing = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Read(nothingLeft)).flow
        assertFalse(step(nothing, Event.Completed((nothing.screen as Screen.Finishing).ticket, null)).flow.covered)
    }

    /** What the server says once the chat's Complete was taken: its own finish is durable, the first prompt still owed. */
    private val chatFinished = chiefOwed.copy(gates = emptyList(), desktopHandoff = DesktopHandoff(DesktopHandoff.State.Complete, required = false))

    /** Reported 2026-12-21: after the onboarding chat the Chief of Staff neither opened nor started. */
    @Test
    fun fromTheChatAFinishTheServerRecordedStillStartsTheChiefOfStaff() {
        // Read after the server opened, and before it (its onboarding.updated came while the chat was up).
        val after = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Settled, Event.Read(chatFinished))
        val before = run(OnboardingFlow(), Event.Read(chatFinished), Event.Opened(joined = true, chatted = true), Event.Settled, Event.Shown(Top.Home))
        for (next in listOf(after, before)) {
            assertEquals(Screen.Intro, next.flow.screen)
            assertTrue(next.flow.startsChief)
            underTheChat(next.flow)
            assertEquals("the server's finish is never completed again", null, next.complete)
            val landing = step(next.flow, Event.Started("chief")).flow
            assertEquals(Screen.Landing("chief"), landing.screen)
            val landed = run(landing, Event.Shown(Top.Other), Event.Landed, Event.Settled, Event.Read(chatFinished.copy(chiefOfStaff = chiefOwed.chiefOfStaff!!.copy(started = true))), Event.Shown(Top.Home)).flow
            assertEquals(Screen.Away, landed.screen)
            assertFalse(landed.covered)
        }
    }

    /** An answer from before the chat's end put a step up, or a completion under way: the finish read next still starts it by itself. */
    @Test
    fun fromTheChatAStaleAnswerDoesNotLoseTheChiefOfStaff() {
        val stale = walk.copy(desktopHandoff = DesktopHandoff(DesktopHandoff.State.None, required = false))
        val walking = run(OnboardingFlow(onboarding = stale), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Shown(Top.Walk), Event.Settled).flow
        assertEquals(Screen.Walking, walking.screen)
        val read = step(walking, Event.Read(chatFinished)).flow
        assertTrue(read.startsChief)
        underTheChat(read)
        // The driver sends no completion once the finish is read, and answers it with nothing.
        val finishing = run(OnboardingFlow(), Event.Opened(joined = true, chatted = true), Event.Shown(Top.Home), Event.Read(nothingLeft), Event.Read(chatFinished)).flow
        val answered = step(finishing, Event.Completed((finishing.screen as Screen.Finishing).ticket, null)).flow
        assertTrue(answered.startsChief)
        underTheChat(answered)
    }

    /** The app gone before the first prompt went: the next launch still owes it, on the intro with its Start. */
    @Test
    fun aRecordedFinishWithTheFirstPromptOwedShowsTheIntroOnTheNextLaunch() {
        val launched = run(OnboardingFlow(), Event.Opened(), Event.Shown(Top.Home), Event.Read(chatFinished)).flow
        assertEquals(Screen.Intro, launched.screen)
        assertTrue(launched.stepping)
        val closed = step(launched, Event.Exit).flow
        assertEquals(Screen.Away, run(closed, Event.Shown(Top.Home), Event.Read(chatFinished)).flow.screen)
    }
}
