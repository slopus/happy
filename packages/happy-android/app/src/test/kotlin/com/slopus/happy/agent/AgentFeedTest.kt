package com.slopus.happy.agent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Home's rows from the catalog, and the journal merged into it. */
class AgentFeedTest {
    /**
     * Recent (happy-cluster docs/pinned-tasks.md, "Recent order"): on Happy Cloud by last activity,
     * or by when a task came back, newest first; elsewhere in the person's list order. No groups:
     * every task the person is in stands there.
     */
    @Test
    fun recentIsByLastActivityOnHappyCloudAndInListOrderElsewhere() {
        fun active(id: String, at: Long) = Wire.agent(id).let { kotlinx.serialization.json.JsonObject(it + ("lastActivityAt" to JsonPrimitive(at))) }
        val snapshot = Wire.bootstrap(
            tasks = listOf(Wire.task("t1", "One", active("a1", 10)), Wire.task("t2", "Two", active("a2", 30)), Wire.task("t3", "Three", active("a3", 20))),
            memberships = listOf(
                Wire.membership("t1", "1"),
                Wire.membership("t2", "2"),
                kotlinx.serialization.json.JsonObject(Wire.membership("t3", "3") + ("returnedAt" to JsonPrimitive(40L))),
            ),
        )
        fun recent(cloud: Boolean) = AgentFeed.derive(catalog(snapshot), recent = cloud).rows
            .dropWhile { it != AgentFeedRow.Section(AgentFeedSection.Tasks) }.drop(1)
            .filterIsInstance<AgentFeedRow.Conversation>().map { it.agentId }
        assertEquals(listOf("a3", "a2", "a1"), recent(cloud = true))
        assertEquals(listOf("a1", "a2", "a3"), recent(cloud = false))
    }

    /**
     * What was shared with the person (`GET /v0/shares`) joins Recent by when it was shared, among
     * the tasks by their activity on Happy Cloud and before them elsewhere, named by who shared it;
     * an automaton with no conversation to open isn't listed.
     */
    @Test
    fun sharedThingsJoinRecentByWhenTheyWereShared() {
        fun active(id: String, at: Long) = Wire.agent(id).let { JsonObject(it + ("lastActivityAt" to JsonPrimitive(at))) }
        val snapshot = Wire.bootstrap(
            tasks = listOf(Wire.task("t1", "One", active("a1", 10)), Wire.task("t2", "Two", active("a2", 30))),
            memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2")),
        )
        val space = "abcdefghijklmnopqrstuvwx"
        val shared = listOf(
            com.slopus.happy.shares.SharedEntry(com.slopus.happy.shares.ShareItem.Space(space), "Board", "u2", at = 20, new = true, canShare = true),
            com.slopus.happy.shares.SharedEntry(com.slopus.happy.shares.ShareItem.Automaton("au1"), "Digest", "u2", at = 40, agentId = "aa1"),
            com.slopus.happy.shares.SharedEntry(com.slopus.happy.shares.ShareItem.Automaton("au2"), "Nowhere", "u2", at = 50),
        )
        val users = mapOf("u2" to TeamUser("u2", "Ada"))
        fun recent(cloud: Boolean) = AgentFeed.derive(catalog(snapshot), recent = cloud, shared = shared, users = users).rows
            .dropWhile { it != AgentFeedRow.Section(AgentFeedSection.Tasks) }.drop(1)
            .takeWhile { it !is AgentFeedRow.Section }
            .map { it.key }
        assertEquals(listOf("shared-automaton:au1", "agent-a2", "shared-space:$space", "agent-a1"), recent(cloud = true))
        assertEquals(listOf("shared-automaton:au1", "shared-space:$space", "agent-a1", "agent-a2"), recent(cloud = false))
        val row = AgentFeed.derive(catalog(snapshot), recent = true, shared = shared, users = users).rows.filterIsInstance<AgentFeedRow.Shared>().first { it.item is com.slopus.happy.shares.ShareItem.Space }
        assertEquals("Ada", row.byName)
        assertTrue(row.new)
        assertTrue(row.canShare)
        // Nothing shared and no task: no Recent at all.
        assertFalse(AgentFeed.derive(catalog(Wire.bootstrap())).rows.contains(AgentFeedRow.Section(AgentFeedSection.Tasks)))
        assertTrue(AgentFeed.derive(catalog(Wire.bootstrap()), shared = shared.take(1)).rows.contains(AgentFeedRow.Section(AgentFeedSection.Tasks)))
    }

    @Test
    fun lineCountsBelongToTheExactWorkspaceAndDisappearWhenCleanOrUnavailable() {
        val snapshot = Wire.bootstrap(
            tasks = listOf(Wire.task("task", "Task", Wire.agent("parent", workspaceId = "root", subtasks = listOf(
                Wire.agent("child", workspaceId = "child-tree", subtask = true, parent = "parent"),
            )))),
            memberships = listOf(Wire.membership("task", "1")),
        )
        val counts = WorkspaceLineChanges("ready", 1234, 7, false, 1.0)
        val feed = AgentFeed.derive(catalog(snapshot), git = mapOf("child-tree" to counts))
        assertEquals(null, feed.conversations.first { it.agentId == "parent" }.lineChanges)
        assertEquals(counts, feed.conversations.first { it.agentId == "child" }.lineChanges)
        for (hidden in listOf(counts.copy(comparison = "unavailable"), counts.copy(insertions = 0, deletions = 0))) {
            assertTrue(AgentFeed.derive(catalog(snapshot), git = mapOf("child-tree" to hidden)).conversations.all { it.lineChanges == null })
        }
    }

    /**
     * Happy Cloud's counts (`GET /v0/tasks/repositories`, desktop's taskRepositories.ts): a task's
     * row sums every checkout in its tree, a subtask's only its own agent's; a failed checkout or one
     * without changes counts nothing, and nothing shows while both sums are 0.
     */
    @Test
    fun cloudCountsSumATasksCheckoutsAndASubtasksOwn() {
        val snapshot = Wire.bootstrap(
            tasks = listOf(
                Wire.task("task", "Task", Wire.agent("parent", subtasks = listOf(
                    Wire.agent("child", subtask = true, parent = "parent"),
                    Wire.agent("idle", subtask = true, parent = "parent"),
                ))),
                Wire.task("clean", "Clean", Wire.agent("tidy")),
            ),
            memberships = listOf(Wire.membership("task", "1"), Wire.membership("clean", "2")),
        )
        val changes = TaskLineChanges.parse(AgentClient.json.parseToJsonElement("""{"tasks":[
            {"taskId":"task","agentId":"parent","repositories":[
                {"repositoryId":"r1","name":"happy","path":"slopus/happy","host":"github.com","avatar":null,"avatarUrl":null,"checkouts":[
                    {"checkoutId":"c1","agentId":"parent","folder":"happy","branch":"happy/a","status":"ready","scoped":true,"computer":{"id":"cmp_1","name":"joy"},"changes":{"changedFiles":3,"insertions":10,"deletions":2,"comparison":"ready"}},
                    {"checkoutId":"c2","agentId":"child","folder":"happy-2","branch":"happy/b","status":"ready","scoped":true,"computer":null,"changes":{"changedFiles":1,"insertions":5,"deletions":1,"comparison":"ready"}},
                    {"checkoutId":"c3","agentId":"child","folder":"happy-3","branch":"happy/c","status":"failed","scoped":true,"computer":null,"changes":{"changedFiles":9,"insertions":100,"deletions":100,"comparison":"ready"}},
                    {"checkoutId":"c4","agentId":"idle","folder":"happy-4","branch":"happy/d","status":"pending","scoped":true,"computer":null,"changes":null}
                ]},
                {"repositoryId":"r2","name":"cluster","path":"slopus/cluster","host":"github.com","checkouts":[
                    {"checkoutId":"c5","agentId":"child","folder":"cluster","branch":"happy/e","status":"ready","scoped":false,"computer":null,"changes":{"changedFiles":1,"insertions":1,"deletions":0,"comparison":"ready"}}
                ]}
            ]},
            {"taskId":"clean","agentId":"tidy","repositories":[{"repositoryId":"r1","checkouts":[
                {"checkoutId":"c6","agentId":"tidy","status":"ready","changes":{"changedFiles":0,"insertions":0,"deletions":0,"comparison":"ready"}}
            ]}]}
        ]}""") as JsonObject)
        val rows = AgentFeed.derive(catalog(snapshot), taskChanges = changes).conversations.associateBy { it.agentId }
        assertEquals(WorkspaceLineChanges("ready", 16, 3, true, 0.0), rows.getValue("parent").lineChanges)
        assertEquals(WorkspaceLineChanges("ready", 6, 1, true, 0.0), rows.getValue("child").lineChanges)
        assertEquals(null, rows.getValue("idle").lineChanges)
        assertEquals(null, rows.getValue("tidy").lineChanges)
        // Off Happy Cloud nothing is read, and the workspace counts stand.
        assertTrue(AgentFeed.derive(catalog(snapshot)).conversations.all { it.lineChanges == null })
    }

    /**
     * Happy Cloud's bootstrap since it dropped workspaces (hc-api 879dff0ad): no `workspaces`, no
     * agent `workspaceId`, each agent its `rootAgentId`. A bot's or task's rows are its own id
     * (desktop's `workspaceless`), its subtasks' too; an agent whose bot or task isn't here yet its root agent's.
     */
    @Test
    fun aBootstrapWithoutWorkspacesListsBotsAndTasksByTheirOwnIds() {
        val bootstrap = AgentClient.json.decodeFromString(WireDesktopBootstrap.serializer(), CloudWire.BOOTSTRAP)
        assertTrue(bootstrap.workspaces.isEmpty())
        val catalog = AgentCatalog().withBootstrap(bootstrap)
        val feed = AgentFeed.derive(catalog)
        val rows = feed.conversations.associateBy { it.agentId }
        assertEquals(mapOf("ab" to "bot_cloud", "as1" to "bot_cloud", "at" to "task_cloud"), rows.mapValues { it.value.workspaceId })
        assertEquals("Scout", rows.getValue("ab").title)
        assertEquals("Ship", rows.getValue("at").title)
        assertEquals("ab", rows.getValue("as1").parentId)
        assertTrue(rows.values.all { it.lineChanges == null })
        assertEquals("bot_cloud", catalog.agent("as1")?.workspaceId)
        // Its bot not read yet: the root agent's id stands in.
        val orphan = catalog.withAgent(CloudWire.agentObject("ax", "rx"))
        assertEquals("rx", orphan.agent("ax")?.workspaceId)
        // Files are its root agent's, on the computer it is on; a sandbox has none to read.
        assertEquals(WorkspaceFiles.At.Agent("ab", "cmp_1"), catalog.cloudFilesAt("bot_cloud"))
        assertEquals(WorkspaceFiles.At.Agent("ab", "cmp_1"), catalog.cloudFilesAt("as1"))
        assertEquals(null, catalog.cloudFilesAt("task_cloud"))
    }

    private fun catalog(bootstrap: kotlinx.serialization.json.JsonObject) =
        AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

    private val sample = Wire.bootstrap(
        bots = listOf(
            Wire.bot("b2", "Second", Wire.agent("ab2"), orderKey = "2", thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"),
            Wire.bot("b1", "Happy", Wire.agent("ab1", subtasks = listOf(Wire.agent("as1", title = "Sub", subtask = true, parent = "ab1",
                subtasks = listOf(Wire.agent("as2", title = "Grandchild", subtask = true, parent = "as1"))))), orderKey = "1"),
            Wire.bot("b3", "Gone", Wire.agent("ab3"), archived = true),
        ),
        tasks = listOf(
            Wire.task("t1", "Fix login", Wire.agent("at1", status = "running_tools"), canArchive = true),
            Wire.task("t2", "Write docs", Wire.agent("at2", unread = true), canArchive = true),
            Wire.task("t3", "Not joined", Wire.agent("at3")),
        ),
        memberships = listOf(Wire.membership("t2", "1"), Wire.membership("t1", "2")),
        projects = listOf(Wire.project("p1", "rig", listOf(Wire.agent("ap1", title = "Refactor", orderKey = "1")))),
        workspaces = listOf(Wire.workspace("w1", "p1", "fix-login", listOf(Wire.agent("aw1", title = "In worktree", question = true)))),
    )

    @Test
    fun rowsNameWhatTheirArchiveArchivesAsDesktopDoes() {
        val rows = AgentFeed.derive(catalog(sample)).conversations.associate { it.agentId to it.archive }
        // Never a bot, nor a subtask (iOS): a subtask goes with its task.
        assertEquals(null, rows.getValue("ab1"))
        assertEquals(null, rows.getValue("ab2"))
        assertEquals(null, rows.getValue("as1"))
        assertEquals(null, rows.getValue("as2"))
        // On a computer a task is archived by its task ID; a project's or worktree's chat by its agent.
        assertEquals(ArchiveTarget("task", "t1", leaves = false), rows.getValue("at1"))
        assertEquals(ArchiveTarget("task", "t2", leaves = false), rows.getValue("at2"))
        assertEquals(ArchiveTarget("agent", "ap1"), rows.getValue("ap1"))
        assertEquals(ArchiveTarget("agent", "aw1"), rows.getValue("aw1"))
        assertFalse(rows.getValue("ap1")!!.leaves)

        // On Happy Cloud every task is left, whoever may archive it: a swipe never archives one for everyone.
        val cloud = AgentFeed.derive(catalog(sample), cloud = true).conversations.associate { it.agentId to it.archive }
        assertEquals(ArchiveTarget("task", "t1", leaves = true), cloud.getValue("at1"))
        assertEquals(ArchiveTarget("task", "t2", leaves = true), cloud.getValue("at2"))
        val mine = Wire.task("t7", "Mine", Wire.agent("at7"), canArchive = true)
        val own = catalog(Wire.bootstrap(tasks = listOf(mine), memberships = listOf(Wire.membership("t7", "1"))))
        assertEquals(ArchiveTarget("task", "t7", leaves = true), AgentFeed.derive(own, cloud = true).conversations.single().archive)
        assertEquals(ArchiveTarget("task", "t7", leaves = false), AgentFeed.derive(own).conversations.single().archive)
        // A computer with a team that doesn't say who may archive a task: left, not archived for the others.
        val said = Wire.task("t6", "Unsaid", Wire.agent("at6"))
        assertTrue(ArchiveTarget.task("t6", said, cloud = false, onePerson = false).leaves)
        assertFalse(ArchiveTarget.task("t6", said, cloud = false, onePerson = true).leaves)

        // A task on a computer the person may not archive is still theirs to leave.
        val locked = JsonObject(Wire.task("t9", "Theirs", Wire.agent("at9", subtasks = listOf(Wire.agent("as9", subtask = true, parent = "at9")))) + ("canArchive" to JsonPrimitive(false)))
        val theirs = AgentFeed.derive(catalog(Wire.bootstrap(tasks = listOf(locked), memberships = listOf(Wire.membership("t9", "1"))))).conversations
        assertEquals(listOf("at9" to ArchiveTarget("task", "t9", leaves = true), "as9" to null), theirs.map { it.agentId to it.archive })

        // A draft is thrown away from its menu, not swiped away.
        val draft = JsonObject(Wire.task("t8", "Draft", Wire.agent("at8")) + ("draft" to JsonPrimitive(true)))
        val drafts = AgentFeed.derive(catalog(Wire.bootstrap(tasks = listOf(draft), memberships = listOf(Wire.membership("t8", "1"))))).conversations
        assertEquals(listOf("at8" to null), drafts.map { it.agentId to it.archive })
    }

    @Test
    fun conversationsComeInTheAgentsOwnOrders() {
        val feed = AgentFeed.derive(catalog(sample))
        assertEquals(
            listOf(
                "section-places", "artifacts",
                "section-bots", "agent-ab1", "agent-as1", "agent-as2", "agent-ab2",
                "section-tasks", "agent-at2", "agent-at1",
                "section-projects", "folder-p1", "agent-ap1", "folder-w1", "agent-aw1",
            ),
            feed.rows.map { it.key },
        )
        val rows = feed.conversations.associateBy { it.agentId }
        assertEquals("Happy", rows.getValue("ab1").title)
        assertEquals(ConversationKind.Subtask, rows.getValue("as1").kind)
        assertEquals(2, rows.getValue("as2").depth)
        assertTrue(rows.getValue("at1").working)
        assertTrue(rows.getValue("at2").unread)
        assertTrue(rows.getValue("aw1").blocked)
        // A project's conversations a level under its folder, a worktree's two.
        assertEquals(1, rows.getValue("ap1").depth)
        assertEquals(2, rows.getValue("aw1").depth)
        assertEquals("as1", rows.getValue("as2").parentId)
        assertEquals(listOf("rig" to 0, "fix-login" to 1), feed.rows.filterIsInstance<AgentFeedRow.Folder>().map { it.name to it.depth })
    }

    @Test
    fun aConnectionWithPluginsListsThemUnderArtifacts() {
        val places = { plugins: Boolean -> AgentFeed.derive(catalog(sample), plugins = plugins).rows.map { it.key }.take(3) }
        assertEquals(listOf("section-places", "artifacts", "plugins"), places(true))
        assertEquals(listOf("section-places", "artifacts", "section-bots"), places(false))
    }

    @Test
    fun thePlacesComeInTheDrawersOrder() {
        val keys = AgentFeed.derive(catalog(sample), feedUnread = 2, plugins = true, pipelines = true).rows.map { it.key }.take(5)
        assertEquals(listOf("section-places", "feed", "artifacts", "plugins", "pipelines"), keys)
    }

    @Test
    fun aServerWithPipelinesListsThemUnderPlugins() {
        val places = { plugins: Boolean, pipelines: Boolean -> AgentFeed.derive(catalog(sample), plugins = plugins, pipelines = pipelines).rows.map { it.key }.take(4) }
        assertEquals(listOf("section-places", "artifacts", "plugins", "pipelines"), places(true, true))
        assertEquals(listOf("section-places", "artifacts", "pipelines", "section-bots"), places(false, true))
    }

    @Test
    fun desktopsHideProjectsLeavesTheProjectsOutLiveAndTheNewerVersionWins() {
        val keys = { catalog: AgentCatalog -> AgentFeed.derive(catalog).rows.map { it.key } }
        val shown = catalog(sample)
        assertTrue("section-projects" in keys(shown))

        // In the snapshot: no projects, their worktrees or their conversations; bots and tasks stay.
        val hidden = catalog(sample.with("userSettings", kotlinx.serialization.json.JsonArray(listOf(Wire.projectsHidden(true, "v2")))))
        assertTrue(hidden.projectsHidden)
        assertEquals(
            listOf("section-places", "artifacts", "section-bots", "agent-ab1", "agent-as1", "agent-as2", "agent-ab2", "section-tasks", "agent-at2", "agent-at1"),
            keys(hidden),
        )

        // Shown again on the desktop: `user_settings.updated` brings them back at once.
        val again = hidden.apply(Wire.event("c1", "user_settings.updated", buildJsonObject { put("setting", Wire.projectsHidden(false, "v3")) })).catalog
        assertFalse(again.projectsHidden)
        assertEquals(keys(shown), keys(again))

        // An older copy (a late event, a snapshot read before the change) never undoes a newer one.
        val stale = again.apply(Wire.event("c2", "user_settings.updated", buildJsonObject { put("setting", Wire.projectsHidden(true, "v1")) })).catalog
        assertFalse(stale.projectsHidden)
        val snapshot = again.withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(),
            sample.with("userSettings", kotlinx.serialization.json.JsonArray(listOf(Wire.projectsHidden(true, "v2"))))))
        assertFalse(snapshot.projectsHidden)

        // Cleared (null) or anything but `true` shows them.
        val cleared = hidden.withSetting(Wire.setting(DesktopSettings.PROJECTS_VISIBILITY, kotlinx.serialization.json.JsonNull, "v9"))
        assertFalse(cleared.projectsHidden)

        // A change made on this phone shows over the agent's until it is answered, and a stale answer keeps a later change.
        val local = shown.withPendingSetting(DesktopSettings.PROJECTS_VISIBILITY, DesktopSettings.projectsVisibility(true), "m1", 5L)
        assertTrue(local.projectsHidden)
        val relocal = local.withPendingSetting(DesktopSettings.PROJECTS_VISIBILITY, DesktopSettings.projectsVisibility(false), "m2", 6L)
        val answered = relocal.settingAcknowledged(DesktopSettings.PROJECTS_VISIBILITY, "m1", Wire.projectsHidden(true, "v4"))
        assertFalse(answered.projectsHidden)
        assertEquals("m2", answered.pendingSettings.getValue(DesktopSettings.PROJECTS_VISIBILITY).mutationId)
        val done = answered.settingAcknowledged(DesktopSettings.PROJECTS_VISIBILITY, "m2", Wire.projectsHidden(false, "v5"))
        assertTrue(done.pendingSettings.isEmpty())
        assertFalse(done.projectsHidden)
    }

    @Test
    fun onlyABotWithAPictureHasOne() {
        val rows = AgentFeed.derive(catalog(sample)).conversations.associateBy { it.agentId }
        assertEquals("/v0/bots/b2/avatar", rows.getValue("ab2").picture)
        assertEquals("1QcSHQRnh493V4dIh4eXh1h4kJUI", rows.getValue("ab2").thumbhash)
        for (id in listOf("ab1", "as1", "at1", "ap1", "aw1")) assertEquals(id, null, rows.getValue(id).picture)
    }

    /**
     * API.md "Projects": `avatar` is `{kind: "image", thumbhash, source}`
     * (bytes at /v0/projects/:id/avatar, whether the person chose it for a
     * local folder or the agent made it), `{kind: "home"}`, or null. A
     * project without a picture wears the placeholder its id picks; a
     * worktree wears nothing.
     */
    @Test
    fun everyProjectWearsAMarkAndASubtasksWorktreeIsListedOnce() {
        val feed = AgentFeed.derive(catalog(Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1", subtasks = listOf(Wire.agent("as1", subtask = true, parent = "ab1", workspaceId = "w2"))))),
            projects = listOf(
                Wire.project("p1", "happy", emptyList(), avatar = "image", thumbhash = "3OcRJYB4d3h3iIeHeEh3eIhw+j2w"),
                Wire.project("p2", "site", emptyList(), orderKey = "2"),
                Wire.project("home", "Home", emptyList(), orderKey = "3", avatar = "home"),
                Wire.project("p/4", "odd", emptyList(), orderKey = "4", avatar = "image"),
            ),
            workspaces = listOf(Wire.workspace("w1", "p1", "feature", emptyList()), Wire.workspace("w2", "p1", "subtask-tree", emptyList(), orderKey = "2")),
        )))
        val folders = feed.rows.filterIsInstance<AgentFeedRow.Folder>()
        assertEquals(listOf("happy", "feature", "site", "Home", "odd"), folders.map { it.name })
        assertEquals(
            listOf(
                FolderMark.Picture("/v0/projects/p1/avatar", "3OcRJYB4d3h3iIeHeEh3eIhw+j2w"),
                null,
                FolderMark.Placeholder("p2"),
                FolderMark.Home,
                FolderMark.Picture("/v0/projects/p%2F4/avatar", null),
            ),
            folders.map { it.mark },
        )
    }

    /** An avatar the wire doesn't describe (an unknown kind, desktop's own `url` form) is no picture. */
    @Test
    fun anUnknownProjectAvatarIsThePlaceholder() {
        val project = buildJsonObject {
            put("id", "p1")
            put("avatar", buildJsonObject { put("url", "https://example.com/a.png") })
        }
        assertEquals(FolderMark.Placeholder("p1"), FolderMark.of("p1", project))
        assertEquals(FolderMark.Placeholder("p1"), FolderMark.of("p1", buildJsonObject { put("id", "p1") }))
    }

    /**
     * happy-ios SidebarRows: a bot or task wears the placeholder its own
     * (owner) id picks, unless it is the person's Happy (Happy's mark) or a
     * bot with a picture; a subtask and a project's conversation wear none.
     */
    @Test
    fun botsAndTasksArePlacedByTheirOwnIds() {
        val feed = AgentFeed.derive(catalog(Wire.bootstrap(
            bots = listOf(
                Wire.bot("b1", "Scout", Wire.agent("ab1")),
                Wire.bot("b2", "Happy", Wire.agent("ab2"), orderKey = "2").let { JsonObject(it + ("systemKey" to JsonPrimitive("chief_of_staff"))) },
            ),
            tasks = listOf(Wire.task("t1", "Ship", Wire.agent("at1"))),
            memberships = listOf(Wire.membership("t1", "1")),
        )))
        val rows = feed.conversations.associateBy { it.agentId }
        assertEquals("b1", rows.getValue("ab1").seed)
        assertFalse(rows.getValue("ab1").happy)
        assertTrue(rows.getValue("ab2").happy)
        assertEquals("t1", rows.getValue("at1").seed)
        // The Chief of Staff goes by the name the computer gives its bot (desktop ca4c303f), not one guessed.
        assertEquals("Happy", feed.chiefOfStaffName())
        assertEquals(null, AgentFeed.derive(catalog(Wire.bootstrap(bots = listOf(Wire.bot("b1", "Scout", Wire.agent("ab1")))))).chiefOfStaffName())
    }

    /** Desktop's bot attention (731c8bbc, 1dc8b566; iOS SidebarRows): hidden leaves the bot out, muted quiets it and its subtasks. */
    @Test
    fun aBotHiddenOnTheDesktopIsLeftOutAndAMutedOneIsQuiet() {
        fun attention(bot: String, muted: Boolean = false, hidden: Boolean = false) = Wire.setting(
            DesktopSettings.BOT_PREFIX + bot, buildJsonObject { put("muted", muted); put("hidden", hidden) }, "v1",
        )
        val feed = AgentFeed.derive(catalog(Wire.bootstrap(
            bots = listOf(
                Wire.bot("b1", "Loud", Wire.agent("ab1", status = "running", unread = true, question = true)),
                Wire.bot("b2", "Quiet", Wire.agent("ab2", status = "running", unread = true, question = true, wait = true,
                    subtasks = listOf(Wire.agent("as2", title = "Sub", status = "running", unread = true, subtask = true, parent = "ab2"))), orderKey = "2"),
                Wire.bot("b3", "Hidden", Wire.agent("ab3"), orderKey = "3"),
            ),
            userSettings = listOf(attention("b2", muted = true), attention("b3", hidden = true)),
        )))
        val rows = feed.conversations.associateBy { it.agentId }
        assertEquals(setOf("ab1", "ab2", "as2"), rows.keys)
        // Every bot hidden, Bots' heading stays for its +; where no bot can be made home drops it (withoutEmptyBots).
        val none = AgentFeed.derive(catalog(Wire.bootstrap(bots = listOf(Wire.bot("b3", "Hidden", Wire.agent("ab3"))), userSettings = listOf(attention("b3", hidden = true)))))
        assertTrue(AgentFeedRow.Section(AgentFeedSection.Bots) in none.rows)
        assertFalse(AgentFeedRow.Section(AgentFeedSection.Bots) in none.withoutEmptyBots().rows)
        assertSame(feed, feed.withoutEmptyBots())
        assertTrue(rows.getValue("ab1").unread && rows.getValue("ab1").blocked)
        for (quiet in listOf("ab2", "as2")) {
            val row = rows.getValue(quiet)
            assertFalse(quiet, row.working || row.unread || row.blocked || row.waiting)
        }
    }

    @Test
    fun aChatOpenedFromARowGetsThatRowsName() {
        val feed = AgentFeed.derive(catalog(sample))
        assertEquals("Happy", feed.title("ab1"))
        assertEquals(null, feed.title("nobody"))
        assertEquals(null, AgentFeed.Empty.title("ab1"))
    }

    @Test
    fun anAgentUpdateMergesByVersionAndKeepsUnchangedRows() {
        val before = catalog(sample)
        val feed = AgentFeed.derive(before)
        val event = Wire.event("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "idle"); put("updatedAt", 3L) }))
        val applied = before.apply(event)
        assertTrue(applied.stale.isEmpty())
        assertEquals("c1", applied.catalog.cursor)
        val next = AgentFeed.reuse(feed, AgentFeed.derive(applied.catalog))
        assertFalse(next.conversations.single { it.agentId == "at1" }.working)
        assertSame(feed.rows.first { it.key == "agent-ab1" }, next.rows.first { it.key == "agent-ab1" })
        // Replayed, or an older copy: nothing changes.
        assertSame(applied.catalog.agents, applied.catalog.apply(event).catalog.agents)
    }

    @Test
    fun aMissedUpdateIsMergedAndReadAgain() {
        val applied = catalog(sample).apply(
            Wire.event("c1", "task.updated", Wire.updated("taskId", "t1", "00x", "05", buildJsonObject { put("name", "Renamed") })),
        )
        assertEquals(listOf(AgentCatalog.Stale("task", "t1")), applied.stale)
        assertEquals("Renamed", AgentFeed.derive(applied.catalog).conversations.single { it.agentId == "at1" }.title)
    }

    @Test
    fun aDelayedOwnerSnapshotNeverUndoesANewerAgent() {
        val live = catalog(sample).apply(
            Wire.event("c1", "agent.updated", Wire.updated("agentId", "ab2", "01", "03", buildJsonObject { put("status", "working") })),
        ).catalog
        val reread = live.withResource("bot", Wire.bot("b2", "Second", Wire.agent("ab2", version = "02"), orderKey = "2", version = "02"))
        assertTrue(AgentFeed.derive(reread).conversations.single { it.agentId == "ab2" }.working)
    }

    @Test
    fun newTasksSubtasksAndMembershipsArrive() {
        var current = catalog(sample)
        current = current.apply(Wire.event("c1", "task.created", buildJsonObject { put("task", Wire.task("t4", "New", Wire.agent("at4"))) })).catalog
        // Created but not yet joined: not in the person's list.
        assertFalse(AgentFeed.derive(current).conversations.any { it.agentId == "at4" })
        current = current.apply(Wire.event("c2", "task.joined", buildJsonObject { put("membership", Wire.membership("t4", "0")) })).catalog
        assertEquals("agent-at4", AgentFeed.derive(current).rows[current.let { AgentFeed.derive(it).rows.indexOfFirst { r -> r.key == "section-tasks" } } + 1].key)
        current = current.apply(Wire.event("c3", "agent.created", buildJsonObject {
            put("agent", Wire.agent("as9", title = "Helper", subtask = true, parent = "at4"))
        })).catalog
        val keys = AgentFeed.derive(current).rows.map { it.key }
        assertEquals(keys.indexOf("agent-at4") + 1, keys.indexOf("agent-as9"))
        current = current.apply(Wire.event("c4", "task.left", buildJsonObject { put("membership", Wire.membership("t4", "0")) })).catalog
        assertFalse(AgentFeed.derive(current).conversations.any { it.agentId == "at4" })
    }

    @Test
    fun aTaskMadeHereShowsFirstBeforeItsEventsCome() {
        val current = catalog(sample).withTask(Wire.task("t5", "New Task", Wire.agent("at5")))
        val rows = AgentFeed.derive(current).rows.map { it.key }
        assertEquals(rows.indexOf("section-tasks") + 1, rows.indexOf("agent-at5"))
    }

    @Test
    fun archivedAndHiddenConversationsAreLeftOut() {
        val current = catalog(sample).apply(
            Wire.event("c1", "agent.updated", Wire.updated("agentId", "ap1", "01", "02", buildJsonObject { put("archivedAt", 7L) })),
        ).catalog
        val ids = AgentFeed.derive(current).conversations.map { it.agentId }
        assertFalse("ap1" in ids)
        assertFalse("ab3" in ids)
        assertFalse("at3" in ids)
    }

    @Test
    fun nothingLoadedIsNotEmpty() {
        assertFalse(AgentFeed.derive(AgentCatalog()).loaded)
        val empty = AgentFeed.derive(catalog(Wire.bootstrap()))
        assertTrue(empty.loaded)
        // The fixed Places rows remain even before anything is created, and Bots' heading for its +.
        assertEquals(listOf("section-places", "artifacts", "section-bots"), empty.rows.map { it.key })
        assertEquals(listOf("section-places", "artifacts"), empty.withoutEmptyBots().rows.map { it.key })
    }

    /** Desktop c17b54ce: the first group is Activity and Artifacts; a Surface the person joined is no row. */
    @Test
    fun theSurfacesThePersonJoinedAreNoRows() {
        val bootstrap = Wire.bootstrap(
            surfaces = listOf(
                Wire.surface("s1", "Ops", "system_monitor", mapOf(Wire.USER to "1")),
                Wire.surface("s2", "Company Drive", "vault", mapOf(Wire.USER to "2")),
            ),
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
        )
        val feed = AgentFeed.derive(catalog(bootstrap))
        assertEquals(listOf("section-places", "artifacts", "section-bots", "agent-ab1"), feed.rows.map { it.key })
    }

    @Test
    fun aSurfaceEventReadsTheSnapshotAgain() {
        val applied = catalog(Wire.bootstrap()).apply(Wire.event("c1", "surface.created", buildJsonObject { put("surfaceId", "s9") }))
        assertEquals(listOf(AgentCatalog.Stale(AgentCatalog.Stale.SNAPSHOT, "")), applied.stale)
        assertEquals("c1", applied.catalog.cursor)
        // A todo inside a list changes nothing home shows.
        assertTrue(catalog(Wire.bootstrap()).apply(Wire.event("c2", "todo.created", buildJsonObject { put("surfaceId", "s9") })).stale.isEmpty())
    }

    /** Desktop's `activity == "running"`: what shimmers a row's title on home. */
    @Test
    fun aConversationRunsWhileItWorksOutsideAQuestionOrAWait() {
        val feed = AgentFeed.derive(
            catalog(
                Wire.bootstrap(
                    bots = listOf(
                        Wire.bot("b1", "Idle", Wire.agent("idle"), orderKey = "1"),
                        Wire.bot("b2", "Busy", Wire.agent("busy", status = "thinking"), orderKey = "2"),
                        Wire.bot("b3", "Asking", Wire.agent("asking", status = "running_tools", question = true), orderKey = "3"),
                        Wire.bot("b4", "Waiting", Wire.agent("waiting", status = "working", wait = true), orderKey = "4"),
                        // Idle itself, but its subtask works: the work it handed off is its own.
                        Wire.bot(
                            "b5", "Delegating",
                            Wire.agent("parent", subtasks = listOf(Wire.agent("child", status = "working", subtask = true, parent = "parent"))),
                            orderKey = "5",
                        ),
                    ),
                ),
            ),
        )
        val rows = feed.conversations.associateBy { it.agentId }
        assertFalse(rows.getValue("idle").running)
        assertTrue(rows.getValue("busy").running)
        assertFalse("a question outranks the work", rows.getValue("asking").running)
        assertFalse("a scheduled wait is still", rows.getValue("waiting").running)
        assertTrue(rows.getValue("waiting").working)
        assertTrue(rows.getValue("child").running)
        assertTrue(rows.getValue("parent").delegating)
        assertTrue(rows.getValue("parent").running)
    }

    @Test
    fun aFolderRunsWhileAConversationInItRunsAndNoneAsks() {
        fun folders(vararg projectAgents: kotlinx.serialization.json.JsonObject, worktree: List<kotlinx.serialization.json.JsonObject> = emptyList()) =
            AgentFeed.derive(
                catalog(
                    Wire.bootstrap(
                        projects = listOf(Wire.project("p1", "rig", projectAgents.toList())),
                        workspaces = listOf(Wire.workspace("w1", "p1", "fix", worktree)),
                    ),
                ),
            ).rows.filterIsInstance<AgentFeedRow.Folder>().associate { it.id to it.running }

        assertEquals(mapOf("p1" to false, "w1" to false), folders(Wire.agent("a"), worktree = listOf(Wire.agent("b"))))
        // The project's own chat works: the project shimmers, its idle worktree doesn't.
        assertEquals(mapOf("p1" to true, "w1" to false), folders(Wire.agent("a", status = "working"), worktree = listOf(Wire.agent("b"))))
        // Work in a worktree runs in its project too.
        assertEquals(mapOf("p1" to true, "w1" to true), folders(Wire.agent("a"), worktree = listOf(Wire.agent("b", status = "thinking"))))
        // A question anywhere under it stills the folder, as desktop's awaitingInput outranks running.
        assertEquals(
            mapOf("p1" to false, "w1" to false),
            folders(Wire.agent("a", status = "working"), worktree = listOf(Wire.agent("b", question = true))),
        )
    }
}
