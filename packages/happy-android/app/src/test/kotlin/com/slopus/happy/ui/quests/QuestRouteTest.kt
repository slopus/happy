package com.slopus.happy.ui.quests

import android.os.Bundle
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.DialogNavigator
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.compose.runtime.remember
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.retired
import com.slopus.happy.ui.serverprojects.ServerProjectRoute
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@Serializable internal data object QuestTestHome

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class QuestRouteTest {
    @get:Rule
    val rule = createComposeRule()

    /** A back stack an older build saved with a page of a quest's own on top restores, and gives way to what is under it. */
    @Test fun aBackStackSavedBeforeTheRenameRestoresToWhatIsUnderIt() = restores(ServerProjectRoute("c1", "q1", "One"))
    @Test fun aBackStackSavedBeforeAQuestWasATaskRestoresToWhatIsUnderIt() = restores(QuestRoute("c1", "q1", "One"))

    /** The name it was saved under, which a build that renames it can't read. */
    @Test fun itsRoutesKeepTheirSavedNames() {
        assertEquals("com.slopus.happy.ui.quests.QuestRoute", QuestRoute.serializer().descriptor.serialName)
        assertEquals("com.slopus.happy.ui.serverprojects.ServerProjectRoute", QuestBeforeRenameRoute.serializer().descriptor.serialName)
    }

    private fun restores(page: Any) {
        var updated by mutableStateOf(false)
        var saved: Bundle? = null
        lateinit var nav: NavHostController
        rule.setContent {
            val context = LocalContext.current
            key(updated) {
                nav = remember { NavHostController(context).apply { navigatorProvider.addNavigator(ComposeNavigator()); navigatorProvider.addNavigator(DialogNavigator()); saved?.let(::restoreState) } }
                NavHost(nav, startDestination = QuestTestHome) {
                    composable<QuestTestHome> { Text("home") }
                    if (updated) { retired<QuestRoute>(nav); retired<QuestBeforeRenameRoute>(nav) }
                    else { composable<QuestRoute> { Text("its page") }; composable<ServerProjectRoute> { Text("old page") } }
                }
            }
        }
        rule.runOnIdle { nav.navigate(page) }
        rule.runOnIdle {
            assertTrue(!nav.currentDestination!!.hasRoute<QuestTestHome>())
            saved = nav.saveState()
            updated = true
        }
        rule.waitForIdle()
        rule.runOnIdle {
            assertTrue(nav.currentDestination!!.hasRoute<QuestTestHome>())
            assertEquals(1, nav.currentBackStack.value.count { it.destination.hasRoute<QuestTestHome>() })
        }
    }
}
