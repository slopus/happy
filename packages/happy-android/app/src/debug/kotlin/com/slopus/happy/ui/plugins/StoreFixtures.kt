package com.slopus.happy.ui.plugins

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.plugins.EndpointOption
import com.slopus.happy.plugins.EndpointProblem
import com.slopus.happy.plugins.EndpointTunnel
import com.slopus.happy.plugins.GroupTool
import com.slopus.happy.plugins.GuideLink
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.Connector
import com.slopus.happy.plugins.MemberInstallation
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginField
import com.slopus.happy.plugins.PluginFieldKind
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.plugins.PluginInstall
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginSharing
import com.slopus.happy.plugins.PluginStore
import com.slopus.happy.plugins.PluginTool
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.SetupGuide
import com.slopus.happy.plugins.StoreAsset
import com.slopus.happy.plugins.StoreCategory
import com.slopus.happy.plugins.StoreFact
import com.slopus.happy.plugins.StoreFeatured
import com.slopus.happy.plugins.StoreMethod
import com.slopus.happy.plugins.StorePreview
import com.slopus.happy.plugins.StorePricing
import com.slopus.happy.plugins.StorePublisher
import com.slopus.happy.plugins.ToolGroup
import java.io.ByteArrayOutputStream

/**
 * Debug builds only: a Happy Cloud server's plugin store as the contract
 * types it, the approved mockups' plugins (Image, GitHub, Audio, Video,
 * App Store Connect, Google Play, RevenueCat, Vercel, a team's own), with
 * every picture drawn here where a server would serve it by digest
 * ([picture]). [PluginsFixturesActivity] and the store's screenshots read it.
 */
object StoreFixtures {
    private fun image(digest: String) = PluginImage("/v0/plugins/images/$digest", null)

    private fun asset(name: String, digest: String, width: Int, height: Int, video: Boolean = false, poster: StoreAsset? = null) =
        StoreAsset(name, video, image(digest), if (video) "video/mp4" else "image/png", width, height, poster)

    private val happy = StorePublisher("Happy", "https://happy.engineering", builtIn = true)
    private val create = StoreCategory("create", "Create", 0)
    private val developer = StoreCategory("developer", "Developer tools", 1)
    private val apps = StoreCategory("apps", "Ship your app", 2)

    private fun group(id: String, title: String, description: String, icon: String, vararg tools: String) =
        ToolGroup(id, title, description, icon, tools.mapIndexed { index, it -> GroupTool("${id}_$index", it, null) })

    private fun store(
        tagline: String,
        category: StoreCategory,
        pricing: StorePricing,
        groups: List<ToolGroup>,
        about: String = "",
        previews: List<StorePreview> = emptyList(),
        featured: StoreFeatured? = null,
        facts: List<StoreFact> = emptyList(),
        methods: List<StoreMethod> = emptyList(),
    ) = PluginStore(tagline, category, happy, pricing, about, facts, previews, featured, groups, methods)

    private fun plugin(id: String, name: String, store: PluginStore?, authRequired: Boolean = false, methods: List<PluginAuthMethod> = emptyList(), install: PluginInstall.State = PluginInstall.State.NotInstalled) = Plugin(
        key = id, id = id, name = name, description = store?.tagline ?: "", version = "2026.12.1", image = image("icon-$id"),
        tools = store?.toolGroups.orEmpty().flatMap { group -> group.tools.map { PluginTool(it.name, it.title) } },
        authRequired = authRequired, authMethods = methods, installability = Installability.Installable, multiInstance = true,
        store = store, install = PluginInstall(install, if (install == PluginInstall.State.NotInstalled) null else "i-$id"),
    )

    private val githubApp = PluginAuthMethod.OAuth("install", "GitHub App", listOf("repo"))
    private val githubToken = PluginAuthMethod.Fields(
        "token", "Personal token",
        listOf(PluginField("token", "Personal access token", "Don't have one? Follow the guide below, it takes about two minutes.", required = true, secret = true, multiline = false)),
    )

    val imagePlugin = plugin(
        "image", "Image",
        store(
            "Make and edit pictures right in the chat", create, StorePricing(StorePricing.Kind.PayPerUse, "Paid from your Happy credits"),
            listOf(
                group("create", "Create images", "Describe what you want and get up to four pictures back, in the size and shape you ask for.", "sparkles-outline", "Make images from a description", "Compare models and what they cost"),
                group("edit", "Edit images", "Change a picture you send or one it made: restyle it, swap the background, fix one detail.", "brush-outline", "Edit or combine pictures"),
                group("upscale", "Upscale", "Make a small picture sharp enough to print.", "expand-outline", "Upscale a picture"),
            ),
            about = "Ask for a picture and get it in the conversation. Agents pick the model that suits the request — **Nano Banana** for quick drafts, **Seedream** for detail — and you pay only for what they make.",
            previews = listOf(
                StorePreview(true, asset("phone-1.png", "preview-image-1", 780, 1688), null),
                StorePreview(true, asset("phone-2.png", "preview-image-2", 780, 1688), null),
                StorePreview(true, asset("phone-3.png", "preview-image-3", 780, 1688), null),
                StorePreview(false, asset("desktop-1.png", "preview-image-desktop", 1600, 1000), null),
            ),
            featured = StoreFeatured("New this week", "Pictures, made right in the chat", asset("featured.png", "featured-image", 1200, 672)),
            facts = listOf(StoreFact("Models", "3", "Nano Banana, Seedream")),
        ),
    )

    val github = plugin(
        "github", "GitHub",
        store(
            "Pull requests, issues and CI for your repos", developer, StorePricing(StorePricing.Kind.OwnAccount, "Uses your GitHub plan"),
            listOf(
                group("pulls", "Pull requests", "Open pull requests, review the changes, leave comments and merge when checks pass.", "git-pull-request-outline", "Open a pull request", "Review changes", "Comment on a line", "Merge", "See changed files"),
                group("issues", "Issues", "File, label, assign and answer issues.", "bug-outline", "File an issue", "Label and assign", "Answer an issue"),
                group("actions", "Actions and CI", "Start workflows, read failing job logs, rerun or cancel runs.", "play-circle-outline", "Start a workflow", "Read a job's log", "Rerun a run"),
                group("code", "Code and branches", "Read files, compare commits, create and clean up branches.", "code-slash-outline", "Read files and folders", "Compare commits", "Create a branch", "Commit a change"),
                group("releases", "Releases", "Draft releases with notes and tags.", "rocket-outline", "Draft a release", "Tag a commit"),
                group("access", "Repositories and access", "Create repositories, manage teams, collaborators and branch rules.", "people-outline", "Create a repository", "Add a collaborator"),
            ),
            about = "GitHub lets your agents work where your code lives: they open pull requests, read why CI failed, answer issues and ship releases, all through your team's connection, so no one pastes tokens into chat.",
            previews = listOf(
                StorePreview(true, asset("phone-1.png", "preview-github-1", 780, 1688), null),
                StorePreview(true, asset("phone-2.png", "preview-github-2", 780, 1688), null),
            ),
            featured = StoreFeatured("Essential for coding", "Your agents open the pull request", asset("featured.png", "featured-github", 1200, 672)),
            methods = listOf(
                StoreMethod("install", "Pick which organizations and repositories it may see. Nothing to copy.", recommended = true, setupGuide = null),
                StoreMethod(
                    "token", "Paste a token from your GitHub account. It acts as you.", recommended = false,
                    setupGuide = SetupGuide(
                        markdown = """
                            ## Create a personal access token

                            GitHub calls it a **fine-grained token**. Give it only the repositories your agents should work in.

                            ![Watch: creating a token](token-video.mp4)

                            1. On GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens** and click **Generate new token**.

                            ![Generate new token](token-1.png)

                            2. Name it `Happy`, pick an expiry, and under **Repository access** choose the repositories agents may use.
                            3. Under **Permissions**, set **Contents** and **Pull requests** to *Read and write*. Add Issues and Actions if you want those too.
                        """.trimIndent(),
                        link = GuideLink("Open GitHub settings", "https://github.com/settings/personal-access-tokens/new"),
                        assets = listOf(
                            asset("token-1.png", "guide-github-1", 1200, 640),
                            asset("token-video.mp4", "guide-github-video", 1280, 720, video = true, poster = asset("token-video-poster.png", "guide-github-poster", 1280, 720)),
                        ),
                    ),
                ),
            ),
        ),
        authRequired = true, methods = listOf(githubApp, githubToken), install = PluginInstall.State.NeedsSetup,
    )

    val audio = plugin(
        "audio", "Audio",
        store(
            "Voiceovers, music, sound effects and transcripts", create, StorePricing(StorePricing.Kind.PayPerUse, "Paid from your Happy credits"),
            listOf(group("speech", "Speech", "Turn text into a natural voice.", "mic-outline", "Read text aloud"), group("music", "Music", "Compose a track from a description.", "musical-notes-outline", "Compose music")),
        ),
        install = PluginInstall.State.Ready,
    )
    private val video = plugin(
        "video", "Video",
        store("Turn a sentence or a photo into a clip", create, StorePricing(StorePricing.Kind.PayPerUse, null), listOf(group("make", "Make videos", "From words or a picture.", "videocam-outline", "Make a video"))),
    )
    private val appStore = plugin(
        "app-store", "App Store Connect",
        store("Builds, TestFlight and reviews for your iOS apps", apps, StorePricing(StorePricing.Kind.OwnAccount, "Uses your Apple developer account"), listOf(group("builds", "Builds", "Upload and track builds.", "cube-outline", "Upload a build"))),
        authRequired = true, install = PluginInstall.State.Ready,
    )
    private val googlePlay = plugin(
        "google-play", "Google Play",
        store("Releases, rollouts and store listings", apps, StorePricing(StorePricing.Kind.OwnAccount, null), listOf(group("release", "Releases", "Tracks and staged rollouts.", "rocket-outline", "Start a rollout"))),
        authRequired = true,
    )
    private val revenueCat = plugin(
        "revenuecat", "RevenueCat",
        store("Subscribers, offerings and what they earn", apps, StorePricing(StorePricing.Kind.OwnAccount, null), listOf(group("subs", "Subscribers", "Look up a customer.", "people-outline", "Find a subscriber"))),
        authRequired = true,
    )
    private val vercel = plugin(
        "vercel", "Vercel",
        store("Deploy, watch logs, manage domains", developer, StorePricing(StorePricing.Kind.Free, "Uses your Vercel plan"), listOf(group("deploy", "Deployments", "Ship and roll back.", "cloud-upload-outline", "Deploy"))),
        authRequired = true,
    )
    /** A team's own: no store page, so it lists by its description. */
    private val crm = Plugin(
        "acme-crm", "acme-crm", "Acme CRM", "Customers and deals from Acme's CRM.", "0.3.0", image("icon-acme-crm"),
        listOf(PluginTool("find_customer", "Finds a customer by name or email.")), authRequired = false, authMethods = emptyList(),
        installability = Installability.Installable, multiInstance = false,
    )

    /** A plugin with several installations: the team's, the reader's own and other members'. */
    private val mcp = Plugin(
        "mcp", "mcp", "Remote MCP", "Tools from any MCP server.", "1.4.0", image("icon-mcp"), emptyList(), authRequired = true,
        authMethods = listOf(PluginAuthMethod.Fields("server", "Remote MCP server", listOf(PluginField("url", "Server URL", "The address its docs give.", required = true, secret = false, multiline = false)))),
        installability = Installability.Installable, multiInstance = true, sharing = PluginSharing.Private,
    )

    const val ME = "u-kai"
    val people = listOf(TeamUser(ME, "Kai Moreno"), TeamUser("u-ada", "Ada Lindqvist")).associateBy(TeamUser::id)
    private val mcpInstallations = listOf(
        PluginInstallation("i-mcp-1", "mcp", "Remote MCP", 1, "Analytics", InstallationStatus.Active, "server", null, true, presentedName = "Grafana", connectedTo = listOf("mcp.grafana.com"), connectedBy = Connector(ME, "Kai Moreno")),
        PluginInstallation("i-mcp-2", "mcp", "Remote MCP", 2, null, InstallationStatus.Active, "server", null, true, presentedName = "Peec AI MCP", connectedTo = listOf("mcp.peec.ai"), connectedBy = Connector("u-ada", "Ada Lindqvist")),
        PluginInstallation("i-mcp-3", "mcp", "Remote MCP", 3, "Issues", InstallationStatus.Active, "server", null, true, presentedName = "Linear", ownerUserId = ME, connectedTo = listOf("mcp.linear.app")),
        PluginInstallation("i-mcp-4", "mcp", "Remote MCP", 4, null, InstallationStatus.NeedsSetup, null, null, true, ownerUserId = ME),
    )
    val memberInstallations = listOf(
        MemberInstallation("mcp", "u-zoe", "Zoe Haddad", InstallationStatus.NeedsSetup),
        MemberInstallation("mcp", "u-ada", "Ada Lindqvist", InstallationStatus.Active, presentedName = "Sentry", connectedTo = listOf("mcp.sentry.dev")),
        MemberInstallation("mcp", "u-ada", "Ada Lindqvist", InstallationStatus.Active, enabled = false, label = "Work", presentedName = "Figma", connectedTo = listOf("mcp.figma.com")),
    )

    /** The store with a plugin installed several times. */
    fun several(canManage: Boolean = true) = snapshot(canManage).let {
        it.copy(plugins = (it.plugins + mcp).sortedBy { p -> p.name.lowercase() }, installations = it.installations + mcpInstallations, memberInstallations = if (canManage) memberInstallations else emptyList())
    }

    /**
     * happy-cluster's Prometheus (`hc-plugins-prometheus`, `lib.rs` and
     * `store_page.rs`): a public address with its credential, or an endpoint
     * picked from the list ([PluginFieldKind.Endpoint]); neither recommended.
     */
    val prometheus = plugin(
        "prometheus", "Prometheus",
        store(
            "Ask your own Prometheus, even a private one", developer, StorePricing(StorePricing.Kind.OwnAccount, "Uses your own Prometheus"),
            listOf(
                group("query", "Queries", "Run PromQL now, at a moment or over a time range.", "stats-chart-outline", "Run a PromQL query", "Query a time range"),
                group("explore", "Metrics and labels", "Find what there is to query: metrics, their meaning, labels and series.", "search-outline", "List label values", "List label names", "List series", "Read what metrics mean"),
                group("status", "Targets, rules and alerts", "See which targets are down, and which rules fire.", "notifications-outline", "List scrape targets", "List rules", "List alerts"),
            ),
            methods = listOf(
                StoreMethod(
                    "url", "For a Prometheus with a public HTTPS address. Enter it with a token or password.", recommended = false,
                    setupGuide = SetupGuide(
                        """
                            ## Connect a public Prometheus

                            1. Copy the address your Prometheus opens at, such as `https://prometheus.example.com`. Include the subpath if it has one.
                            2. Get the credential the proxy or service in front of it expects: a **bearer token**, or a **username and password**. Make one for Happy that can only read.
                            3. Enter them here. Happy runs one tiny query to check them.

                            Prometheus has no sign-in of its own. If yours opens without any credential, anyone with the address can read your metrics: keep it private and use a Happy tunnel instead.

                            To cut Happy off, revoke the credential where you made it.
                        """.trimIndent(),
                        link = null, assets = emptyList(),
                    ),
                ),
                StoreMethod(
                    "endpoint", "For a Prometheus in a private network, through a Happy tunnel, or one whose credential is already saved as an endpoint.", recommended = false,
                    setupGuide = SetupGuide(
                        """
                            ## Connect through a Happy tunnel

                            1. Open **Settings → Tunnels**, click **Add tunnel** and run its command on a machine that reaches Prometheus.
                            2. On the tunnel, click **Add route**. Choose a host name, such as `prometheus.tunnel`, and enter the address that machine reaches Prometheus at, such as `http://10.0.0.5:9090`. Add a header if Prometheus asks for a credential.
                            3. Choose that route here, with the base path if Prometheus has one.

                            Any other **endpoint secret** with one host works the same way: add it in **Settings → Secrets**. For a plugin the whole team uses, the secret must be the team's.
                        """.trimIndent(),
                        link = null, assets = emptyList(),
                    ),
                ),
            ),
        ),
        authRequired = true,
        methods = listOf(
            PluginAuthMethod.Fields(
                "url", "Public HTTPS address",
                listOf(
                    PluginField("url", "Prometheus URL", "Its public HTTPS address, with its subpath if it has one. No credentials in it.", required = true, secret = false, multiline = false),
                    PluginField("token", "Bearer token", "Sent as Authorization: Bearer. Leave it empty to use a username and password.", required = false, secret = true, multiline = false),
                    PluginField("username", "Username", "For basic authentication, with the password.", required = false, secret = false, multiline = false),
                    PluginField("password", "Password", "For basic authentication, with the username.", required = false, secret = true, multiline = false),
                ),
            ),
            PluginAuthMethod.Fields(
                "endpoint", "Private network or saved endpoint",
                listOf(
                    PluginField("secret_id", "Endpoint", "The Happy tunnel route or endpoint secret that reaches Prometheus.", required = true, secret = false, multiline = false, kind = PluginFieldKind.Endpoint),
                    PluginField("base_path", "Base path", "Only if Prometheus is served under a subpath, such as /prometheus.", required = false, secret = false, multiline = false),
                ),
            ),
        ),
        install = PluginInstall.State.NeedsSetup,
    )

    /** Every kind of endpoint the list answers: a route whose tunnel is online, one offline, one reached directly, and each that can't be used. */
    val endpoints = listOf(
        EndpointOption("s-cloud", "Grafana Cloud metrics", "prometheus-prod.grafana.net", 443, null, null),
        EndpointOption("s-lab", "Lab Prometheus", "prometheus-lab.tunnel", 9090, EndpointTunnel("Lab", online = false), null),
        EndpointOption("s-office", "Office Prometheus", "prometheus.tunnel", 443, EndpointTunnel("Office", online = true), null),
        EndpointOption("s-wide", "Internal APIs", "*.example.com", 443, null, EndpointProblem.SeveralHosts),
        EndpointOption("s-mine", "My Prometheus", "metrics.example.dev", 443, null, EndpointProblem.Personal),
        EndpointOption("s-old", "Old office", "old.tunnel", 443, null, EndpointProblem.TunnelRemoved),
    )

    /** More than fit without a search. */
    val manyEndpoints = endpoints.take(3) + (1..20).map { EndpointOption("s-$it", "Cluster $it", "prometheus-$it.tunnel", 443, EndpointTunnel("Cluster $it", online = it % 3 != 0), null) } + endpoints.drop(3)

    /** The store with Prometheus installed for the team and waiting for its endpoint. */
    fun withPrometheus(status: InstallationStatus = InstallationStatus.NeedsSetup) = snapshot().let {
        it.copy(
            plugins = it.plugins + prometheus,
            installations = it.installations + PluginInstallation("i-prometheus", "prometheus", "Prometheus", 1, null, status, "endpoint".takeIf { status == InstallationStatus.Active }, null, true),
        )
    }

    val plugins = listOf(imagePlugin, github, audio, video, appStore, googlePlay, revenueCat, vercel, crm).sortedBy { it.name.lowercase() }

    val installations = listOf(
        PluginInstallation("i-github", "github", "GitHub", 1, null, InstallationStatus.NeedsSetup, null, null, true),
        PluginInstallation("i-audio", "audio", "Audio", 1, null, InstallationStatus.Active, null, null, true),
        PluginInstallation("i-app-store", "app-store", "App Store Connect", 1, null, InstallationStatus.Active, "key", null, true),
    )

    fun snapshot(canManage: Boolean = true) = PluginsSnapshot(plugins, installations, canManage)

    /** Every picture the fixture's store serves, drawn: icons, previews, featured art, a guide's figure and a video's poster. */
    fun picture(path: String): ByteArray {
        val digest = path.substringAfterLast('/')
        val bitmap = when {
            digest.startsWith("icon-") -> icon(digest.removePrefix("icon-"))
            digest.startsWith("preview-") -> preview(digest)
            digest.startsWith("featured-") -> featured(digest == "featured-github")
            digest == "guide-github-1" -> guideScreenshot()
            digest == "guide-github-poster" || digest == "guide-github-video" -> poster()
            else -> throw IllegalArgumentException(digest)
        }
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun paint(color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }

    private fun gradient(canvas: Canvas, width: Float, height: Float, from: Int, to: Int) {
        canvas.drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, width, height, from, to, Shader.TileMode.CLAMP) })
    }

    private fun glow(canvas: Canvas, x: Float, y: Float, radius: Float, color: Int) {
        canvas.drawCircle(x, y, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = RadialGradient(x, y, radius, color, color and 0x00FFFFFF, Shader.TileMode.CLAMP) })
    }

    private fun icon(id: String): Bitmap {
        val side = 256f
        val bitmap = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val white = paint(0xFFFFFFFF.toInt())
        val stroke = paint(0xFFFFFFFF.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = 14f; strokeJoin = Paint.Join.ROUND; strokeCap = Paint.Cap.ROUND }
        when (id) {
            "image" -> {
                gradient(canvas, side, side, 0xFFFF6A88.toInt(), 0xFF7B3FF2.toInt())
                canvas.drawRoundRect(RectF(58f, 74f, 198f, 186f), 18f, 18f, stroke)
                canvas.drawCircle(150f, 112f, 14f, white)
                canvas.drawPath(Path().apply { moveTo(66f, 178f); lineTo(112f, 128f); lineTo(152f, 178f); close() }, white)
                star(canvas, 200f, 62f, 22f, white)
            }
            "github" -> {
                canvas.drawColor(0xFF1F2328.toInt())
                canvas.drawCircle(128f, 128f, 78f, white)
                val ink = paint(0xFF1F2328.toInt())
                canvas.drawCircle(128f, 120f, 46f, ink)
                canvas.drawPath(Path().apply { moveTo(86f, 104f); lineTo(90f, 58f); lineTo(120f, 80f); close() }, ink)
                canvas.drawPath(Path().apply { moveTo(170f, 104f); lineTo(166f, 58f); lineTo(136f, 80f); close() }, ink)
                canvas.drawRect(110f, 150f, 146f, 210f, ink)
            }
            "audio" -> {
                canvas.drawColor(0xFFFFE4EA.toInt())
                val bar = paint(0xFFF0334F.toInt())
                listOf(40, 70, 110, 150, 90, 130, 170, 120, 80, 50).forEachIndexed { index, height ->
                    val x = 46f + index * 18f
                    canvas.drawRoundRect(RectF(x, 128f - height / 2f, x + 9f, 128f + height / 2f), 5f, 5f, bar)
                }
            }
            "video" -> {
                canvas.drawColor(0xFFE3ECFF.toInt())
                canvas.drawRoundRect(RectF(52f, 72f, 204f, 184f), 16f, 16f, paint(0xFF2F5BEA.toInt()))
                canvas.drawPath(Path().apply { moveTo(112f, 102f); lineTo(156f, 128f); lineTo(112f, 154f); close() }, white)
            }
            "app-store" -> {
                gradient(canvas, side, side, 0xFF1AC8FC.toInt(), 0xFF1D6FF2.toInt())
                canvas.drawLine(128f, 60f, 76f, 190f, stroke)
                canvas.drawLine(128f, 60f, 180f, 190f, stroke)
                canvas.drawLine(70f, 150f, 186f, 150f, stroke)
            }
            "prometheus" -> {
                canvas.drawColor(0xFFE6522C.toInt())
                canvas.drawPath(Path().apply { moveTo(128f, 44f); cubicTo(150f, 84f, 186f, 104f, 178f, 150f); lineTo(78f, 150f); cubicTo(70f, 110f, 112f, 96f, 128f, 44f); close() }, white)
                canvas.drawRoundRect(RectF(74f, 162f, 182f, 178f), 6f, 6f, white)
                canvas.drawRoundRect(RectF(96f, 190f, 160f, 206f), 8f, 8f, white)
            }
            "google-play" -> {
                canvas.drawColor(0xFFFFFFFF.toInt())
                canvas.drawPath(Path().apply { moveTo(72f, 56f); lineTo(200f, 128f); lineTo(72f, 200f); close() }, paint(0xFF00A173.toInt()))
                canvas.drawPath(Path().apply { moveTo(72f, 56f); lineTo(150f, 128f); lineTo(72f, 128f); close() }, paint(0xFF4285F4.toInt()))
                canvas.drawPath(Path().apply { moveTo(150f, 128f); lineTo(200f, 128f); lineTo(165f, 148f); close() }, paint(0xFFFBBC04.toInt()))
                canvas.drawPath(Path().apply { moveTo(72f, 128f); lineTo(150f, 128f); lineTo(72f, 200f); close() }, paint(0xFFEA4335.toInt()))
            }
            "revenuecat" -> {
                canvas.drawColor(0xFFFFE9E6.toInt())
                canvas.drawRoundRect(RectF(60f, 70f, 196f, 186f), 22f, 22f, paint(0xFFF2545B.toInt()))
                canvas.drawLine(84f, 160f, 120f, 124f, stroke)
                canvas.drawLine(120f, 124f, 140f, 140f, stroke)
                canvas.drawLine(140f, 140f, 176f, 100f, stroke)
            }
            "vercel" -> {
                canvas.drawColor(0xFF000000.toInt())
                canvas.drawPath(Path().apply { moveTo(128f, 64f); lineTo(200f, 188f); lineTo(56f, 188f); close() }, white)
            }
            else -> {
                gradient(canvas, side, side, 0xFF0F9D8A.toInt(), 0xFF0B6E99.toInt())
                canvas.drawText("A", 128f, 166f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); textSize = 120f; textAlign = Paint.Align.CENTER; typeface = Typeface.DEFAULT_BOLD })
            }
        }
        return bitmap
    }

    private fun star(canvas: Canvas, x: Float, y: Float, r: Float, paint: Paint) {
        canvas.drawPath(Path().apply {
            moveTo(x, y - r); quadTo(x, y, x + r, y); quadTo(x, y, x, y + r); quadTo(x, y, x - r, y); quadTo(x, y, x, y - r); close()
        }, paint)
    }

    private fun featured(github: Boolean): Bitmap {
        val bitmap = Bitmap.createBitmap(1200, 672, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        if (github) {
            gradient(canvas, 1200f, 672f, 0xFF111827.toInt(), 0xFF1F2A44.toInt())
            canvas.save()
            canvas.translate(120f, -60f)
            canvas.scale(0.8f, 0.8f, 1120f, 90f)
            canvas.rotate(3f, 820f, 220f)
            canvas.drawRoundRect(RectF(560f, 90f, 1120f, 360f), 28f, 28f, paint(0xFFFFFFFF.toInt()))
            canvas.drawCircle(610f, 140f, 12f, paint(0xFF1F883D.toInt()))
            canvas.drawRoundRect(RectF(640f, 128f, 860f, 152f), 12f, 12f, paint(0xFF1F883D.toInt()))
            canvas.drawRoundRect(RectF(600f, 190f, 1060f, 222f), 12f, 12f, paint(0xFF1F2328.toInt()))
            canvas.drawRoundRect(RectF(600f, 240f, 960f, 262f), 10f, 10f, paint(0xFF8C959F.toInt()))
            for (index in 0 until 4) canvas.drawRoundRect(RectF(600f + index * 118f, 300f, 700f + index * 118f, 314f), 7f, 7f, paint(0xFF1F883D.toInt()))
            canvas.restore()
        } else {
            gradient(canvas, 1200f, 672f, 0xFF7B2FF7.toInt(), 0xFFF107A3.toInt())
            listOf(Triple(680f, 0xFF7DD3FC.toInt(), -6f), Triple(880f, 0xFFFB923C.toInt(), 4f), Triple(1080f, 0xFF5EEAD4.toInt(), -3f)).forEach { (x, color, angle) ->
                canvas.save()
                canvas.rotate(angle, x, 200f)
                val card = RectF(x - 85f, 50f, x + 85f, 280f)
                canvas.drawRoundRect(card, 30f, 30f, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = LinearGradient(card.left, card.top, card.right, card.bottom, color, 0xFF6D28D9.toInt(), Shader.TileMode.CLAMP) })
                glow(canvas, x, 150f, 70f, 0xCCFFE4B5.toInt())
                canvas.restore()
            }
        }
        return bitmap
    }

    /** A phone screenshot: the headline over the plugin's tint, then the chat it shows. */
    private fun preview(digest: String): Bitmap {
        val width = 780f
        val height = 1688f
        val bitmap = Bitmap.createBitmap(780, 1688, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val (from, to, headline) = when (digest) {
            "preview-image-1" -> Triple(0xFF8B5CF6.toInt(), 0xFFD946EF.toInt(), listOf("Ask for a picture.", "Get four."))
            "preview-image-2" -> Triple(0xFF0EA5E9.toInt(), 0xFF3B82F6.toInt(), listOf("Edit with words,", "not layers."))
            "preview-image-3" -> Triple(0xFFF97316.toInt(), 0xFFEC4899.toInt(), listOf("Any size,", "any shape."))
            "preview-github-1" -> Triple(0xFF111827.toInt(), 0xFF334155.toInt(), listOf("Agents open the", "pull request."))
            else -> Triple(0xFF047857.toInt(), 0xFF10B981.toInt(), listOf("CI went red?", "It reads the log."))
        }
        gradient(canvas, width, height, from, to)
        val title = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); textSize = 64f; typeface = Typeface.DEFAULT_BOLD }
        headline.forEachIndexed { index, line -> canvas.drawText(line, 60f, 170f + index * 76f, title) }
        // The phone's screen.
        val screen = RectF(60f, 340f, 720f, height + 60f)
        canvas.drawRoundRect(screen, 48f, 48f, paint(0xFFFFFFFF.toInt()))
        val grey = paint(0xFFE9E9EE.toInt())
        canvas.drawRoundRect(RectF(300f, 420f, 680f, 500f), 36f, 36f, grey)
        val small = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF1F2328.toInt(); textSize = 26f }
        canvas.drawText(if (digest.startsWith("preview-image")) "Make a winter cover…" else "Fix the duplicate bug…", 330f, 470f, small)
        if (digest.startsWith("preview-image")) {
            val colors = listOf(0xFF60A5FA.toInt() to 0xFFF472B6.toInt(), 0xFFF97316.toInt() to 0xFF7C2D12.toInt(), 0xFF155E75.toInt() to 0xFF7DD3FC.toInt(), 0xFF365314.toInt() to 0xFFFDE68A.toInt())
            colors.forEachIndexed { index, (a, b) ->
                val x = 100f + (index % 2) * 300f
                val y = 560f + (index / 2) * 300f
                val tile = RectF(x, y, x + 280f, y + 280f)
                canvas.drawRoundRect(tile, 24f, 24f, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = LinearGradient(tile.left, tile.top, tile.right, tile.bottom, a, b, Shader.TileMode.CLAMP) })
                glow(canvas, x + 140f, y + 120f, 90f, 0xAAFFF1C1.toInt())
            }
            for (line in 0 until 3) canvas.drawRoundRect(RectF(100f, 1200f + line * 50f, if (line == 2) 480f else 680f, 1226f + line * 50f), 13f, 13f, grey)
        } else {
            canvas.drawRoundRect(RectF(100f, 560f, 680f, 760f), 24f, 24f, paint(0xFFF6F8FA.toInt()))
            canvas.drawRoundRect(RectF(130f, 600f, 520f, 632f), 12f, 12f, paint(0xFF1F2328.toInt()))
            canvas.drawRoundRect(RectF(130f, 652f, 420f, 674f), 11f, 11f, paint(0xFF8C959F.toInt()))
            for (index in 0 until 4) canvas.drawRoundRect(RectF(130f + index * 134f, 710f, 250f + index * 134f, 726f), 8f, 8f, paint(0xFF1F883D.toInt()))
            for (line in 0 until 4) canvas.drawRoundRect(RectF(100f, 820f + line * 50f, if (line == 3) 420f else 680f, 846f + line * 50f), 13f, 13f, grey)
        }
        return bitmap
    }

    /** GitHub's developer settings, as the token guide's first figure. */
    private fun guideScreenshot(): Bitmap {
        val bitmap = Bitmap.createBitmap(1200, 640, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(0xFFFFFFFF.toInt())
        canvas.drawRect(0f, 0f, 1200f, 70f, paint(0xFFF6F8FA.toInt()))
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF1F2328.toInt(); textSize = 30f }
        canvas.drawText("Settings / Developer settings", 40f, 46f, text)
        listOf("GitHub Apps", "OAuth Apps", "Personal access tokens", "   Fine-grained tokens", "   Tokens (classic)").forEachIndexed { index, label ->
            canvas.drawText(label, 40f, 140f + index * 70f, text)
        }
        val highlight = paint(0xFFF59E0B.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = 6f }
        canvas.drawRoundRect(RectF(30f, 335f, 380f, 380f), 10f, 10f, highlight)
        canvas.drawText("Fine-grained personal access tokens", 460f, 140f, Paint(text).apply { typeface = Typeface.DEFAULT_BOLD; textSize = 36f })
        canvas.drawText("Tokens you have generated that can be used to access the GitHub API.", 460f, 190f, Paint(text).apply { textSize = 22f; color = 0xFF59636E.toInt() })
        canvas.drawRoundRect(RectF(460f, 230f, 760f, 290f), 10f, 10f, paint(0xFF1F883D.toInt()))
        canvas.drawText("Generate new token", 490f, 270f, Paint(text).apply { color = 0xFFFFFFFF.toInt(); typeface = Typeface.DEFAULT_BOLD })
        canvas.drawRoundRect(RectF(450f, 220f, 770f, 300f), 14f, 14f, highlight)
        return bitmap
    }

    private fun poster(): Bitmap {
        val bitmap = Bitmap.createBitmap(1280, 720, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        gradient(canvas, 1280f, 720f, 0xFF0F172A.toInt(), 0xFF1E293B.toInt())
        canvas.drawRoundRect(RectF(1100f, 640f, 1240f, 690f), 10f, 10f, paint(0xFF000000.toInt()))
        canvas.drawText("1:12", 1130f, 676f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); textSize = 30f; typeface = Typeface.DEFAULT_BOLD })
        return bitmap
    }
}
