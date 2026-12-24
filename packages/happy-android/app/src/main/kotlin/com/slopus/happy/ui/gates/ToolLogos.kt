package com.slopus.happy.ui.gates

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import com.slopus.happy.R
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.ui.plugins.PluginMark

/**
 * A plugin the tools step names, as the app ships it: happy-cluster's id,
 * its name (a brand's, never translated) and its logo, in the app so the
 * step draws it on its first frame, with no catalog and no network
 * (Kirill, 2026-12-15).
 */
internal class BundledTool(val id: String, val name: String, @DrawableRes val logo: Int)

/**
 * Every plugin the tools step names ([GITHUB], [ToolJob]'s and
 * [MORE_FIRST]), by id. Each logo is happy-cluster's own (the `assets` PNG
 * of its plugin crate), 224 square in `drawable-nodpi` as
 * `plugin_logo_<id>.png`: a 56 logo at the densest screen. A plugin added
 * to the step is added here with its logo; one whose logo changes on the
 * server changes here in the next release.
 */
internal val BUNDLED_TOOLS: Map<String, BundledTool> = listOf(
    BundledTool("github", "GitHub", R.drawable.plugin_logo_github),
    BundledTool("vercel", "Vercel", R.drawable.plugin_logo_vercel),
    BundledTool("cloudflare", "Cloudflare", R.drawable.plugin_logo_cloudflare),
    BundledTool("kubernetes", "Kubernetes", R.drawable.plugin_logo_kubernetes),
    BundledTool("grafana", "Grafana", R.drawable.plugin_logo_grafana),
    BundledTool("gitlab", "GitLab", R.drawable.plugin_logo_gitlab),
    BundledTool("app_store", "App Store Connect", R.drawable.plugin_logo_app_store),
    BundledTool("google_play", "Google Play", R.drawable.plugin_logo_google_play),
    BundledTool("revenuecat", "RevenueCat", R.drawable.plugin_logo_revenuecat),
    BundledTool("stripe", "Stripe", R.drawable.plugin_logo_stripe),
    BundledTool("search_console", "Google Search Console", R.drawable.plugin_logo_search_console),
    BundledTool("browser_use", "Browser Use", R.drawable.plugin_logo_browser_use),
    BundledTool("firecrawl", "Firecrawl", R.drawable.plugin_logo_firecrawl),
    BundledTool("telegram", "Telegram Bot", R.drawable.plugin_logo_telegram),
    BundledTool("browserbase", "Browserbase", R.drawable.plugin_logo_browserbase),
    BundledTool("mcp", "Remote MCP", R.drawable.plugin_logo_mcp),
).associateBy { it.id }

/**
 * A plugin's logo on the tools step, [size] square with a [radius] corner:
 * the one the app ships ([BUNDLED_TOOLS]) wherever it has one, drawn at
 * once; any other plugin's as the server serves it ([PluginMark]).
 */
@Composable
internal fun ToolLogo(id: String, image: PluginImage?, size: Dp, radius: Dp) {
    val bundled = BUNDLED_TOOLS[id]
    if (bundled != null) {
        Image(
            painterResource(bundled.logo),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(size).clip(RoundedCornerShape(radius)),
        )
    } else {
        PluginMark(image, size, radius)
    }
}
