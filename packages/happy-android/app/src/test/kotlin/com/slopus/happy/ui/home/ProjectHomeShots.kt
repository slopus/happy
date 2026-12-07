package com.slopus.happy.ui.home

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.model.HomeModelFixtures.machine
import com.slopus.happy.model.HomeModelFixtures.machineMetadata
import com.slopus.happy.model.HomeModelFixtures.rigMetadata
import com.slopus.happy.model.HomeModelFixtures.session
import com.slopus.happy.model.SessionListGrouping
import com.slopus.happy.net.ConnectionStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Home grouped by project for review, written only when HAPPY_SHOTS_DIR is
 * set: a project with two chats in its own checkout, a worktree with one,
 * a worktree with two, and a project with only a worktree; light and dark.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProjectHomeShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val noon = LocalDate.of(2026, 10, 16).atTime(12, 0).toInstant(ZoneOffset.UTC).toEpochMilli()

    private fun chat(id: String, title: String, project: String, workspace: String? = null, createdAt: Long) = session(
        id,
        metadata = rigMetadata(projectId = project, projectName = project, workspaceId = workspace, workspaceName = workspace ?: "") {
            putJsonObject("summary") {
                put("text", title)
                put("updatedAt", noon)
            }
        },
        createdAt = createdAt,
        lastMessageSentAt = noon - createdAt,
    )

    private fun shot(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val rig = machine("machine-1", machineMetadata { put("displayName", "Studio"); put("machineKind", "rig") })
        val sessions = listOf(
            chat("h1", "Main chat", "happy", createdAt = 1),
            chat("h2", "Fix the sidebar", "happy", createdAt = 2),
            chat("w1", "Login flow", "happy", "gdansk", createdAt = 3),
            chat("w2", "Second chat in Gdansk", "happy", "vilnius", createdAt = 4),
            chat("w3", "Third chat in Vilnius", "happy", "vilnius", createdAt = 5),
            chat("s1", "Landing page", "site", "krakow", createdAt = 6),
        )
        val state = deriveHomeList(
            HomeListInputs(HomeSnapshot(sessions, listOf(rig)), SessionListGrouping.Project, true, emptySet(), emptySet(), emptySet()),
            ZoneOffset.UTC,
            LocalDate.of(2026, 10, 16),
        )
        val callbacks = HomeListCallbacks(
            onOpen = {}, onMenu = {}, onArchive = {}, onSetArchiveHidden = {}, onToggleProject = {},
            onOpenMachine = {}, onCreateWorkspace = {}, onProjectMenu = { _, _ -> },
        )
        val actions = HomeScreenActions(
            onSettings = {}, onNewSession = {}, onTroubleshoot = {}, onOpenUrl = {}, onWhatsNew = {}, onLinkComputer = {}, onCompose = {},
        )
        rule.setHappyContent(dark) {
            HomeScreen(state, ConnectionStatus.CONNECTED, SessionListGrouping.Project, callbacks, actions, accounts = AccountMenu(listOf(AccountMenuEntry("acc", "Steve", active = true))))
        }
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "project-home-${if (dark) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun light() = shot(dark = false)

    @Test fun dark() = shot(dark = true)
}
