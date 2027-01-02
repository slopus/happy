package com.slopus.happy.ui.plugins

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.plugins.GroupState
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginRefusal
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.plugins.SetupGuide
import com.slopus.happy.plugins.StoreAsset
import com.slopus.happy.plugins.continues
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.HappySwitch
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object PluginSetupTags {
    const val SCREEN = "pluginSetup.screen"
    const val SAVE = "pluginSetup.save"
    /** What the server said of the whole form, over its fields. */
    const val PROBLEM = "pluginSetup.problem"
    const val CONNECTED = "pluginSetup.connected"
    const val GUIDE = "pluginSetup.guide"
    const val GUIDE_LINK = "pluginSetup.guideLink"
    const val GROUPS_FOOTER = "pluginSetup.groupsFooter"
    fun method(id: String) = "pluginSetup.method.$id"
    fun connect(id: String) = "pluginSetup.connect.$id"
    fun copyLink(id: String) = "pluginSetup.copyLink.$id"
    fun back(id: String) = "pluginSetup.back.$id"
    fun group(id: String) = "pluginSetup.group.$id"
    fun asset(name: String) = "pluginSetup.asset.$name"
}

/** The sign-in a saved form goes on with; a new one each time, so saving again goes on again. */
class PluginSignInNext(val methodId: String)

/** Sizes of the setup dialog. */
object PluginSetupSpec {
    val introIcon = 48.dp
    val stepTop = 24.dp
    val stepGap = 8.dp
    val step = happyTextStyle(fontSize = 12, lineHeight = 16, letterSpacing = 0.8f, weight = FontWeight.SemiBold)
    val cardRadius = 16.dp
    val cardPadding = 16.dp
    val selectedBorder = 2.dp
    val radio = 20.dp
    val label = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.Medium)
    val body = happyTextStyle(fontSize = 14, lineHeight = 20)
    val badge = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold)
    val connectHeight = 36.dp
    val fieldHeight = 48.dp
    val groupTile = 36.dp
    val playButton = 56.dp
}

/**
 * Setting a plugin up, the full-screen dialog Steve's configure modal is on
 * a phone (a ✕ in the bar, Save or Done at its end): (1) how it signs in,
 * one card per method with its summary, the recommended one badged, the
 * picked one ringed in the text colour (only when there is a choice); (2)
 * connect in the browser, or the method's fields; the method's guide under
 * the form, its pictures and videos the plugin's own, with no guide no
 * link; (3) which tool groups agents may use, one switch each, when the
 * server says how they stand ([groups]).
 * [onSave] gets the fields typed (empty for none) and the groups picked
 * when they changed; the page closes once it worked, or goes on to the
 * sign-in [next] names when the server the form named signs people in.
 * [onCopyLink] copies a sign-in's address, to finish in any browser.
 * [setup] is what the fields start from.
 */
@Composable
fun PluginSetupScreen(
    state: PluginsState,
    pluginKey: String,
    installationId: String,
    groups: Map<String, GroupState>?,
    acts: PluginActs,
    signingIn: Boolean,
    onConnect: (PluginAuthMethod.OAuth) -> Unit,
    onSave: (method: PluginAuthMethod.Fields?, values: Map<String, String>, groups: List<String>?) -> Unit,
    onLink: (String) -> Unit,
    onPlay: (StoreAsset) -> Unit,
    onClose: () -> Unit,
    next: PluginSignInNext? = null,
    onCopyLink: (PluginAuthMethod.OAuth) -> Unit = {},
    setup: SetupFields = SetupFields.None,
) {
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    val plugin = snapshot?.plugin(pluginKey)
    val installation = snapshot?.installations?.firstOrNull { it.id == installationId }
    val store = plugin?.store
    val methods = plugin?.authMethods.orEmpty()
    // A sign-in that continues a form is reached through it, never picked.
    val pickable = methods.filter { it.continues == null }
    // Only the person's own pick is kept: the default is read again each time, since the page opens before its plugins are read.
    var chosen by rememberSaveable(installationId) { mutableStateOf<String?>(null) }
    LaunchedEffect(next) { if (next != null) chosen = next.methodId }
    val choose = { id: String ->
        // What was refused in one form isn't about another.
        if (id != chosen) acts.refusal = null
        chosen = id
    }
    val picked = chosen?.takeIf { id -> methods.any { it.id == id } }
        ?: installation?.authMethod?.takeIf { id -> methods.any { it.id == id } }
        ?: store?.methods?.firstOrNull { it.recommended }?.id?.takeIf { id -> methods.any { it.id == id } }
        ?: pickable.firstOrNull()?.id
    val method = methods.firstOrNull { it.id == picked }
    // Each method's form keeps its own: switching takes nothing along, and coming back finds what was typed.
    val typedIn = remember(installationId) { mutableMapOf<String, MutableMap<String, String>>() }
    val values = typedIn.getOrPut(method?.id.orEmpty()) { mutableStateMapOf() }
    val switches = remember(installationId) { mutableStateMapOf<String, Boolean>() }
    var groupsChanged by rememberSaveable(installationId) { mutableStateOf(false) }
    val storeGroups = store?.toolGroups.orEmpty()
    if (groups != null && switches.isEmpty()) storeGroups.forEach { switches[it.id] = groups[it.id] != GroupState.Off }
    val fields = method as? PluginAuthMethod.Fields
    // What it is set up with already is shown, but is nothing to save until the person changes something.
    val start = setup.of(method?.id.orEmpty())
    val typed = fields != null && start.edited(fields, values)
    val ready = fields == null || !typed || start.ready(fields, values)
    val save = {
        onSave(
            fields.takeIf { typed },
            if (typed) start.sent(fields!!, values) else emptyMap(),
            if (groupsChanged) storeGroups.filter { switches[it.id] == true }.map { it.id } else null,
        )
    }
    Screen(
        header = {
            StackHeader(
                plugin?.let { stringResource(R.string.plugins_setup_title, installation?.let(::installationTitle) ?: it.name) } ?: stringResource(R.string.plugins_title),
                onClose,
                closes = true,
            ) {
                if (installation != null && snapshot.mayChange(installation)) {
                    TextButton(onClick = save, enabled = ready && acts.pending == null, modifier = Modifier.testTag(PluginSetupTags.SAVE)) {
                        if (acts.pending == PluginActionTags.SAVE || (typed && start.current == null)) {
                            CircularProgressIndicator(Modifier.size(18.dp), color = HappyTheme.colors.text, strokeWidth = 2.dp)
                        } else {
                            Text(
                                stringResource(if (typed) R.string.plugins_save else R.string.plugins_done),
                                style = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold),
                                color = if (ready) HappyTheme.colors.text else HappyTheme.colors.textSecondary,
                            )
                        }
                    }
                }
            }
        },
        avoidKeyboard = true,
        ground = HappyTheme.colors.surface,
    ) {
        ItemList(modifier = Modifier.testTag(PluginSetupTags.SCREEN), ground = HappyTheme.colors.surface) {
            if (plugin == null || installation == null) {
                ItemGroup {
                    if (state == PluginsState.Loading) Item(title = stringResource(R.string.plugins_loading), loading = true, showChevron = false)
                    else Item(title = stringResource(R.string.plugins_refused_gone), titleColor = HappyTheme.colors.textSecondary, showChevron = false)
                }
                return@ItemList
            }
            val colors = HappyTheme.colors
            Column(Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current).padding(horizontal = StoreSpec.margin)) {
                Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    PluginIcon(plugin.image, PluginSetupSpec.introIcon)
                    Spacer(Modifier.width(16.dp))
                    Text(setupWords(installation), style = PluginSetupSpec.body, color = colors.textSecondary)
                }
                var step = 0
                if (pickable.size > 1) {
                    Step(++step, stringResource(R.string.plugins_step_method))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        pickable.forEach { each ->
                            val about = store?.method(each.id)
                            MethodCard(each.id, each.label, about?.summary, about?.recommended == true, each.id == (method?.continues ?: picked)) { choose(each.id) }
                        }
                    }
                }
                val connected = installation.status == InstallationStatus.Active && (installation.authMethod == null || installation.authMethod == method?.id)
                when (method) {
                    is PluginAuthMethod.OAuth -> {
                        Step(++step, stringResource(R.string.plugins_step_connect))
                        ConnectCard(plugin.name, method, connected, acts.pending == PluginActionTags.method(method.id), acts.pending == null) { onConnect(method) }
                        if (!connected) CopySignInLink(method, acts, { onCopyLink(method) }, method.after?.let { form -> { choose(form) } })
                        if (signingIn && !connected) Text(stringResource(R.string.plugins_signed_in_browser), style = StoreSpec.note, color = colors.textSecondary, modifier = Modifier.padding(top = 8.dp))
                    }
                    is PluginAuthMethod.Fields -> {
                        Step(++step, stringResource(R.string.plugins_step_fields))
                        (acts.refusal as? PluginRefusal.Said)?.let { FormProblem(it) }
                        key(method.id) { FieldsForm(method, values, acts, start) }
                        if (connected) Connected(plugin.name, Modifier.padding(top = 12.dp))
                    }
                    null -> Unit
                }
                store?.method(method?.id.orEmpty())?.setupGuide?.let { Guide(it, onLink, onPlay) }
                if (groups != null && storeGroups.isNotEmpty()) {
                    Step(++step, stringResource(R.string.plugins_step_tools))
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(PluginSetupSpec.cardRadius)).background(cardGround())) {
                        storeGroups.forEachIndexed { index, group ->
                            val on = switches[group.id] == true
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .toggleable(on, enabled = snapshot.mayChange(installation), role = Role.Switch) { switches[group.id] = it; groupsChanged = true }
                                    .padding(horizontal = 16.dp, vertical = 12.dp)
                                    .testTag(PluginSetupTags.group(group.id)),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                GroupTile(group, index, PluginSetupSpec.groupTile)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(group.title, style = PluginSetupSpec.label, color = colors.text)
                                    if (group.description.isNotBlank()) Text(group.description, style = PluginSetupSpec.body, color = colors.textSecondary, maxLines = 2)
                                }
                                Spacer(Modifier.width(8.dp))
                                // The row is the toggle; the switch shows it.
                                HappySwitch(checked = on, onCheckedChange = null, enabled = snapshot.mayChange(installation))
                            }
                            if (index < storeGroups.lastIndex) Box(Modifier.padding(start = 64.dp).fillMaxWidth().height(hairline()).background(colors.divider))
                        }
                    }
                    Text(
                        stringResource(R.string.plugins_groups_on, storeGroups.count { switches[it.id] == true }, storeGroups.size),
                        style = StoreSpec.note,
                        color = colors.textSecondary,
                        modifier = Modifier.padding(top = 8.dp).testTag(PluginSetupTags.GROUPS_FOOTER),
                    )
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
    // A form says what the server said of it itself; anything else is an alert.
    if (fields == null || acts.refusal !is PluginRefusal.Said) RefusalAlert(acts)
}

@Composable
private fun cardGround(): Color = if (HappyTheme.colors.dark) HappyTheme.colors.surfaceHigh else HappyTheme.colors.grouped.background

/** A step's title: "2 · CONNECT", 12/16 semibold capitals, 24 above, 8 below. */
@Composable
private fun Step(number: Int, title: String) {
    Text(
        "$number · ${title.uppercase()}",
        style = PluginSetupSpec.step,
        color = HappyTheme.colors.textSecondary,
        modifier = Modifier.padding(top = PluginSetupSpec.stepTop, bottom = PluginSetupSpec.stepGap).semantics { heading() },
    )
}

/** A way to sign in: radio, label (with Recommended), summary; the picked one ringed 2 in the text colour. */
@Composable
private fun MethodCard(id: String, label: String, summary: String?, recommended: Boolean, picked: Boolean, onPick: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(PluginSetupSpec.cardRadius)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(cardGround())
            .then(if (picked) Modifier.border(PluginSetupSpec.selectedBorder, colors.text, shape) else Modifier)
            .clickable(role = Role.RadioButton, onClick = onPick)
            .semantics { selected = picked }
            .padding(PluginSetupSpec.cardPadding)
            .testTag(PluginSetupTags.method(id)),
        verticalAlignment = Alignment.Top,
    ) {
        Radio(picked)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = PluginSetupSpec.label, color = colors.text, modifier = Modifier.weight(1f, fill = false))
                if (recommended) {
                    Spacer(Modifier.width(8.dp))
                    Text(
                        stringResource(R.string.plugins_recommended),
                        style = PluginSetupSpec.badge,
                        color = if (colors.dark) Color(0xFF30D158) else Color(0xFF1B7F3B),
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(Color(0x2434C759)).padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            summary?.takeIf { it.isNotBlank() }?.let { Text(it, style = PluginSetupSpec.body, color = colors.textSecondary) }
        }
    }
}

@Composable
internal fun Radio(on: Boolean) {
    val ink = HappyTheme.colors.text
    Box(
        Modifier.padding(top = 1.dp).size(PluginSetupSpec.radio).clip(RoundedCornerShape(50))
            .border(2.dp, if (on) ink else HappyTheme.colors.textSecondary, RoundedCornerShape(50)),
        contentAlignment = Alignment.Center,
    ) {
        if (on) Box(Modifier.size(10.dp).clip(RoundedCornerShape(50)).background(ink))
    }
}

/** Sign-in in the browser: what happens, then Connect; once connected, says so and offers it again. */
@Composable
private fun ConnectCard(name: String, method: PluginAuthMethod.OAuth, connected: Boolean, loading: Boolean, enabled: Boolean, onConnect: () -> Unit) {
    val colors = HappyTheme.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(PluginSetupSpec.cardRadius)).background(cardGround()).padding(PluginSetupSpec.cardPadding),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(stringResource(R.string.plugins_connect_title, method.label), style = PluginSetupSpec.label, color = colors.text)
            Text(stringResource(R.string.plugins_connect_body, name), style = PluginSetupSpec.body, color = colors.textSecondary)
        }
        if (connected) Connected(name)
        StoreButton(
            stringResource(if (connected) R.string.plugins_connect_again else R.string.plugins_connect),
            onConnect,
            Modifier.fillMaxWidth().testTag(PluginSetupTags.connect(method.id)),
            quiet = connected,
            loading = loading,
            enabled = enabled,
        )
    }
}

/** The sign-in's address to finish in any browser, what that means, and the way back to the form it continues. */
@Composable
private fun CopySignInLink(method: PluginAuthMethod.OAuth, acts: PluginActs, onCopy: () -> Unit, onBack: (() -> Unit)?) {
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        StoreButton(
            stringResource(R.string.plugins_copy_sign_in_link),
            onCopy,
            Modifier.fillMaxWidth().testTag(PluginSetupTags.copyLink(method.id)),
            quiet = true,
            loading = acts.pending == PluginActionTags.copyLink(method.id),
            enabled = acts.pending == null,
        )
        Text(stringResource(R.string.plugins_copy_sign_in_link_hint), style = StoreSpec.note, color = HappyTheme.colors.textSecondary)
        if (onBack != null) {
            StoreButton(
                stringResource(R.string.common_back),
                onBack,
                Modifier.fillMaxWidth().testTag(PluginSetupTags.back(method.id)),
                quiet = true,
                enabled = acts.pending == null,
            )
        }
    }
}

/** It is signed in: a check and what agents may do now, on the success tint. */
@Composable
private fun Connected(name: String, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val ink = if (colors.dark) Color(0xFF30D158) else Color(0xFF1B7F3B)
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color(0x1F34C759)).padding(12.dp).testTag(PluginSetupTags.CONNECTED),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.CheckmarkCircle, 20.dp, ink)
        Spacer(Modifier.width(10.dp))
        Column {
            Text(stringResource(R.string.plugins_connected_title), style = PluginSetupSpec.label, color = ink)
            Text(stringResource(R.string.plugins_connected_body, name), style = PluginSetupSpec.body, color = colors.text)
        }
    }
}

/** What the server said of the whole form (a tunnel offline): its words on the error tint, 12 over the fields, brought into view and read out as it comes. */
@Composable
private fun FormProblem(problem: PluginRefusal.Said) {
    val colors = HappyTheme.colors
    val view = remember { BringIntoViewRequester() }
    LaunchedEffect(problem) { view.bringIntoView() }
    Row(
        Modifier.padding(bottom = 12.dp).fillMaxWidth().bringIntoViewRequester(view).clip(RoundedCornerShape(12.dp)).background(colors.boxError.background).padding(12.dp)
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.testTag(PluginSetupTags.PROBLEM),
    ) {
        Icon(Ionicon.AlertCircleOutline, 20.dp, colors.boxError.text)
        Spacer(Modifier.width(10.dp))
        Text(problem.message, style = PluginSetupSpec.body, color = colors.text, modifier = Modifier.weight(1f))
    }
}

/** A fields method: each field's label over its 48 box, the server's word on it after a refusal, then its help. */
@Composable
private fun FieldsForm(method: PluginAuthMethod.Fields, values: MutableMap<String, String>, acts: PluginActs, setup: SetupFields) {
    val refused = (acts.refusal as? PluginRefusal.Fields)?.fields.orEmpty()
    val colors = HappyTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (field in method.fields) {
            Text(field.label, style = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.Medium), color = colors.text)
            if (setup.picks(field)) EndpointField(field, setup, values, acts) else HappyTextField(
                value = setup.text(field, values),
                onValueChange = { values[field.key] = it },
                placeholder = field.label,
                textStyle = happyTextStyle(fontSize = 16, lineHeight = 22),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                minHeight = PluginSetupSpec.fieldHeight,
                cornerRadius = 12.dp,
                singleLine = !field.multiline,
                enabled = acts.pending == null,
                visualTransformation = if (field.secret) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(
                    keyboardType = if (field.secret) KeyboardType.Password else KeyboardType.Ascii,
                    imeAction = if (field.multiline) ImeAction.Default else ImeAction.Next,
                    autoCorrectEnabled = false,
                ),
                modifier = Modifier.fillMaxWidth().testTag(PluginActionTags.field(field.key)),
            )
            refused[field.key]?.let { Text(it, style = StoreSpec.note, color = colors.textDestructive, modifier = Modifier.testTag(PluginActionTags.fieldError(field.key))) }
            if (field.help.isNotBlank()) Text(field.help, style = StoreSpec.note, color = colors.textSecondary)
        }
    }
}

/**
 * A method's guide under the form: GUIDE with its link at the end, then
 * its Markdown, each `![alt](name)` the plugin's own picture at its width,
 * or a video's poster with a play button that opens it.
 */
@Composable
private fun Guide(guide: SetupGuide, onLink: (String) -> Unit, onPlay: (StoreAsset) -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth().testTag(PluginSetupTags.GUIDE)) {
        Row(Modifier.fillMaxWidth().padding(top = PluginSetupSpec.stepTop, bottom = PluginSetupSpec.stepGap), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.plugins_guide).uppercase(), style = PluginSetupSpec.step, color = colors.textSecondary, modifier = Modifier.weight(1f))
            guide.link?.let { link ->
                Row(
                    Modifier.clip(RoundedCornerShape(8.dp)).clickable { onLink(link.url) }.padding(4.dp).testTag(PluginSetupTags.GUIDE_LINK),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ionicon.OpenOutline, 16.dp, colors.textLink)
                    Spacer(Modifier.width(4.dp))
                    Text(link.label, style = StoreSpec.heroMaker, color = colors.textLink)
                }
            }
        }
        MarkdownView(
            parseMarkdown(guide.markdown),
            onLink = onLink,
            image = { block ->
                guide.asset(block.url)?.let { asset ->
                    Box(Modifier.padding(vertical = 8.dp).fillMaxWidth().aspectRatio(asset.width.toFloat() / asset.height).testTag(PluginSetupTags.asset(asset.name))) {
                        StorePicture(asset, Modifier.matchParentSize(), 12.dp)
                        if (asset.video) {
                            Box(
                                Modifier.align(Alignment.Center).size(PluginSetupSpec.playButton).clip(RoundedCornerShape(50)).background(Color.White)
                                    .clickable(role = Role.Button, onClickLabel = stringResource(R.string.plugins_play_video)) { onPlay(asset) }
                                    .padding(start = 3.dp),
                                contentAlignment = Alignment.Center,
                            ) { NamedGlyph("play", 24.dp, Color.Black) }
                            if (block.alt.isNotBlank()) {
                                Text(block.alt, style = PluginSetupSpec.label, color = Color.White, modifier = Modifier.align(Alignment.BottomStart).padding(12.dp))
                            }
                        }
                    }
                }
            },
        )
    }
}
