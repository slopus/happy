package com.slopus.happy.ui.connection

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.CloudProviderException
import com.slopus.happy.agent.PluginProvider
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.plugins.PluginIcon
import com.slopus.happy.ui.settings.SettingsPageSpec
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The plugin providers in Add's sheet: one row per provider a manager may
 * add and hasn't yet, by its name with the plugin's picture. No sign-in and
 * no key: a tap opens its models ([PluginModelsPage]).
 */
@Composable
internal fun PluginProviderRows(plugins: List<PluginProvider>, onOpen: (PluginProvider) -> Unit) {
    for (plugin in plugins) {
        Item(
            title = plugin.name,
            icon = { PluginIcon(plugin.image, SettingsPageSpec.tile) },
            showChevron = true,
            onClick = { onOpen(plugin) },
            modifier = Modifier.testTag(CloudProvidersTags.plugin(plugin.id)),
        )
    }
}

/**
 * Settings › Inference's added plugin providers, for those who manage them:
 * the plugin's picture and the provider's name over how many models it
 * offers; a tap manages them.
 */
@Composable
internal fun PluginProviderGroup(plugins: List<PluginProvider>, onOpen: (PluginProvider) -> Unit) {
    if (plugins.isEmpty()) return
    ItemGroup(title = stringResource(R.string.plugins_title)) {
        for (plugin in plugins) {
            Item(
                title = plugin.name,
                subtitle = pluralResource(R.plurals.cloud_plugin_models, plugin.modelIds.size, plugin.modelIds.size),
                icon = { PluginIcon(plugin.image, SettingsPageSpec.tile) },
                onClick = { onOpen(plugin) },
                modifier = Modifier.testTag(CloudProvidersTags.pluginProvider(plugin.id)),
            )
        }
    }
}

/**
 * A plugin provider's models as a checklist, its picture and name over
 * them, then whose they are and who pays: Add provider once one is
 * checked ([removable] false), or Manage models' Save with Remove provider
 * under it, which asks first. [onSave] sends the checked ids (none removes
 * it); [onDone] follows once the server took them.
 */
@Composable
internal fun PluginModelsPage(
    provider: PluginProvider,
    onSave: suspend (List<String>) -> Unit,
    onDone: () -> Unit,
    onBack: (() -> Unit)? = null,
    removable: Boolean = false,
) {
    val colors = HappyTheme.colors
    var picked by rememberSaveable(provider.id) { mutableStateOf(provider.modelIds.filter { id -> provider.models.any { it.id == id } }) }
    var saving by remember { mutableStateOf<List<String>?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var confirming by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun save(ids: List<String>) {
        if (saving != null) return
        saving = ids
        failed = null
        scope.launch {
            try {
                onSave(ids)
                onDone()
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudProviderException) {
                failed = e.message
            } catch (_: Exception) {
                failed = ""
            } finally {
                saving = null
            }
        }
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 8.dp)) {
        onBack?.let { androidx.activity.compose.BackHandler(onBack = it) }
        Row(
            Modifier.fillMaxWidth().padding(start = if (onBack == null) 24.dp else 8.dp, end = 24.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (onBack != null) {
                androidx.compose.material3.IconButton(onClick = onBack, modifier = Modifier.testTag(CloudProvidersTags.FAMILY_BACK)) {
                    Icon(Ionicon.ChevronBack, 22.dp, colors.textLink)
                }
            }
            PluginIcon(provider.image, SettingsPageSpec.tile)
            Text(provider.name, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        for (model in provider.models) {
            val checked = model.id in picked
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(enabled = saving == null, role = Role.Checkbox) { picked = if (checked) picked - model.id else picked + model.id }
                    .semantics { selected = checked }
                    .padding(horizontal = 24.dp, vertical = 11.dp)
                    .testTag(CloudProvidersTags.pluginModel(model.id)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(model.name, style = happyTextStyle(fontSize = 16, lineHeight = 22), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (checked) Icon(Ionicon.Checkmark, 20.dp, colors.textLink)
            }
        }
        Text(
            stringResource(R.string.cloud_plugin_note, provider.pluginName),
            style = happyTextStyle(fontSize = 13, lineHeight = 18),
            color = colors.textSecondary,
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp),
        )
        val title = stringResource(if (removable) R.string.common_save else R.string.cloud_plugin_add)
        RoundButton(
            title = title,
            onClick = { save(provider.models.map { it.id }.filter { it in picked }) },
            enabled = picked.isNotEmpty(),
            loading = saving?.isNotEmpty() == true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag(CloudProvidersTags.PLUGIN_SAVE),
        )
        failed?.let {
            Text(
                it.ifEmpty { stringResource(R.string.cloud_failed) },
                style = happyTextStyle(fontSize = 13, lineHeight = 18),
                color = colors.textDestructive,
                modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp).testTag(CloudProvidersTags.FAILED),
            )
        }
        if (removable) {
            Text(
                stringResource(R.string.cloud_plugin_remove),
                style = happyTextStyle(fontSize = 16, lineHeight = 22),
                color = colors.textDestructive,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .clickable(enabled = saving == null, role = Role.Button) { confirming = true }
                    .padding(horizontal = 24.dp, vertical = 12.dp)
                    .testTag(CloudProvidersTags.PLUGIN_REMOVE),
            )
        }
    }
    if (confirming) {
        HappyAlert(
            Alert(
                stringResource(R.string.cloud_plugin_remove_title, provider.name),
                stringResource(R.string.cloud_plugin_remove_body, provider.pluginName),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.cloud_plugin_remove), destructive = true) { save(emptyList()) },
                ),
            ),
            onDismiss = { confirming = false },
        )
    }
}

/** Manage models for an added plugin provider, as a sheet over Settings › Inference. */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
internal fun PluginModelsSheet(provider: PluginProvider, onSave: suspend (List<String>) -> Unit, onDismiss: () -> Unit) {
    val sheet = androidx.compose.material3.rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = HappyTheme.colors.surface) {
        PluginModelsPage(
            provider, onSave,
            onDone = { scope.launch { sheet.hide() }.invokeOnCompletion { onDismiss() } },
            removable = true,
        )
    }
}
