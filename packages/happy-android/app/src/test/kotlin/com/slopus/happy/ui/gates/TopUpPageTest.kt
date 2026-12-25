package com.slopus.happy.ui.gates

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.ClusterCredit
import com.slopus.happy.agent.CreditTopUp
import com.slopus.happy.agent.FakePayments
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.browser.StripePage
import com.slopus.happy.ui.components.ToastTags
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Add credit from a conversation, on screen, over happy-cluster's payments routes in memory. No onboarding is behind it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TopUpPageTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private var left = 0
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
        override val lifecycle: Lifecycle get() = registry
    }

    @After fun leaveStripe() = StripePage.back()

    private fun show(server: FakePayments, theme: ThemePreference = ThemePreference.Light) {
        val client = AgentClient(server, "t")
        val topUp = CreditTopUp(ClusterCredit(client))
        rule.setContent {
            HappyTheme(preference = theme) {
                CompositionLocalProvider(LocalLifecycleOwner provides owner) { TopUpPage(client, topUp, events, offered = null) { left++ } }
            }
        }
        rule.waitUntil(5_000) { topUp.state.value.step != CreditTopUp.Step.Loading }
        rule.waitForIdle()
    }

    private fun page(): String? = shadowOf(ApplicationProvider.getApplicationContext<Application>())
        .let { app -> generateSequence { app.nextStartedActivity }.mapNotNull { it.dataString }.lastOrNull() }

    /** Stripe's page over the app, and back with [uri] (null: closed by hand). */
    private fun back(uri: String?) {
        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.STARTED }
        rule.runOnIdle {
            if (uri != null) assertTrue(StripePage.returned(uri)) else StripePage.back()
            owner.registry.currentState = Lifecycle.State.RESUMED
        }
        rule.waitForIdle()
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.mainClock.advanceTimeBy(4_000)
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun withACardTheAmountIsPaidAndTheConversationComesBack() {
        val server = FakePayments()
        show(server)
        listOf(500L, 1000L, 2000L).forEach { rule.onNodeWithTag(OnboardingStepTags.amount(it)).assertIsDisplayed() }
        rule.onNodeWithTag(OnboardingStepTags.amount(1000)).assertIsSelected()
        rule.barSkipMissing()
        shot("top-up")
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        assertEquals("https://checkout.stripe.com/t1", page())
        assertEquals(0, left)
        server.pay()
        back("happy://payments/done?kind=top-up")
        assertEquals(1, left)
    }

    @Test fun cancelledOnStripeClaimsNothingAndTheAmountsAreBack() {
        val server = FakePayments()
        show(server)
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        back("happy://payments/canceled?kind=top-up")
        assertEquals(0, left)
        rule.onNodeWithText("Add $10").assertIsEnabled()
        rule.onNodeWithTag(OnboardingStepTags.amount(500)).assertIsEnabled()
        rule.onNodeWithText("Credit pays for Happy Inference, the AI your agents use. Pay once through Stripe. Nothing renews.").assertIsDisplayed()
        // Closed by hand reads the same.
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        back(null)
        assertEquals(0, left)
        rule.onNodeWithText("Add $10").assertIsEnabled()
        assertEquals("the same top-up", 1, server.tops.size)
    }

    @Test fun aPaymentNotConfirmedYetWaitsAndOffersNoSecondOne() {
        val server = FakePayments()
        show(server)
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        back("happy://payments/done?kind=top-up")
        assertEquals(0, left)
        rule.onNodeWithText("Stripe hasn’t confirmed your payment yet, so no credit has been added. This page moves on by itself once it does.").assertIsDisplayed()
        rule.onNodeWithText("Add $10").assertDoesNotExist()
        rule.onNodeWithTag(OnboardingStepTags.amount(500)).assertIsNotEnabled()
        shot("top-up-pending")
        rule.onNodeWithText("Check again").performClick()
        rule.waitForIdle()
        assertEquals(0, left)
        // The webhook lands: the event alone moves the page on.
        server.pay()
        rule.runOnIdle { events.tryEmit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap()))) }
        rule.waitForIdle()
        assertEquals(1, left)
    }

    @Test fun aPaymentThatFailedSaysNothingWasAdded() {
        val server = FakePayments()
        show(server)
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        server.tops.single().state = "ended"
        back("happy://payments/done?kind=top-up")
        rule.onNodeWithText("The payment didn’t go through, so no credit was added. You can try again.").assertIsDisplayed()
        rule.onNodeWithText("Add $10").assertIsEnabled()
        assertEquals(0, left)
    }

    @Test fun paymentsUnavailableSaysSoAndTriesAgain() {
        val server = FakePayments()
        show(server)
        server.refusal = 503 to "payments_unavailable"
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("This server can't take payments right now. Try again later.")
        shot("top-up-unavailable")
        server.refusal = null
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        assertEquals("https://checkout.stripe.com/t1", page())
        assertEquals(0, left)
    }

    @Test fun withoutACardTheBonusIsOfferedThenTheTopUp() {
        val server = FakePayments(card = false, bonus = "available")
        show(server)
        rule.onNodeWithText("Get $10 free credit").assertIsDisplayed()
        rule.onNodeWithText("Add a card to claim, valid for 30 days. You won't be charged now.").assertIsDisplayed()
        shot("card-first")
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        assertEquals("https://checkout.stripe.com/setup", page())
        server.addCard()
        back("happy://payments/done?kind=setup")
        rule.onNodeWithText("Your $10 card bonus was added. Go back to the chat and retry, or add more credit.").assertIsDisplayed()
        rule.onNodeWithText("Add $10").assertIsEnabled()
        shot("top-up-after-bonus")
        assertEquals(0, left)
    }

    @Test fun theCardCanBeSkipped() {
        show(FakePayments(card = false, bonus = "available"))
        rule.barSkip().performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Add $10").assertIsDisplayed()
        rule.barSkipMissing()
    }

    @Test fun withoutTheBonusTheTopUpComesFirst() {
        show(FakePayments(card = false, bonus = null))
        rule.onNodeWithText("Add $10").assertIsDisplayed()
        rule.onNodeWithText("Add card").assertDoesNotExist()
    }

    @Test fun refusedByTheServerOffersNoPayment() {
        show(FakePayments().apply { refusal = 403 to "forbidden" })
        rule.onNodeWithText("Your team’s Happy credits have run out. Ask a server owner to add credit.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertDoesNotExist()
    }

    @Test fun outOfReachIsTriedAgain() {
        val server = FakePayments().apply { refusal = 500 to "internal" }
        show(server)
        server.refusal = null
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Add $10").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun smallAndDark() {
        show(FakePayments(), ThemePreference.Dark)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsDisplayed()
        shot("top-up-small-dark")
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteractionsProvider.barSkipMissing() = onNode(skipInTheBar).assertDoesNotExist()
}
