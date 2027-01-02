package com.slopus.happy.ui.plugins

import androidx.compose.runtime.Immutable
import com.slopus.happy.plugins.CurrentSetup
import com.slopus.happy.plugins.EndpointOption
import com.slopus.happy.plugins.EndpointsState
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginField
import com.slopus.happy.plugins.PluginFieldKind

/**
 * What a setup form's fields start from: the endpoints to pick from as they
 * stand ([state], read again through [onRefresh]; a server without the list
 * draws the plain text field) and what the installation is set up with now
 * ([current], through [method]). What the person filled in is kept apart,
 * by field key, as `values`: a field not in it shows what is current.
 * Saving replaces the whole setup, so the form sends all it shows.
 */
@Immutable
class SetupFields(
    val state: EndpointsState,
    /** Null until it is read: nothing may be saved over what isn't known yet. */
    val current: CurrentSetup? = CurrentSetup(),
    /** The method [current] is of; null for one not set up. */
    val method: String? = null,
    val onRefresh: () -> Unit = {},
) {
    /** These for the form of [id]: another method than the one it is set up with starts blank. */
    fun of(id: String): SetupFields = if (id == method) this else SetupFields(state, CurrentSetup(), id, onRefresh)

    /** Whether [field] is picked from the list rather than typed. */
    fun picks(field: PluginField): Boolean = field.kind == PluginFieldKind.Endpoint && state != EndpointsState.Unsupported

    /** The endpoint [field] shows: the one picked, else the one it is connected through; null when neither is listed any more. */
    fun shown(field: PluginField, picked: String?): EndpointOption? =
        (state as? EndpointsState.Loaded)?.options?.firstOrNull { it.secretId == (picked ?: current?.endpoints?.get(field.key)) }

    /** What a typed [field] is set to now; a secret's isn't known, and an endpoint's ID is never shown. */
    private fun currentText(field: PluginField): String =
        if (field.secret || field.kind != PluginFieldKind.Text) "" else current?.texts?.get(field.key).orEmpty()

    /** What the box of a typed [field] holds. */
    fun text(field: PluginField, values: Map<String, String>): String = values[field.key] ?: currentText(field)

    /** What the form would send for [field]. */
    private fun value(field: PluginField, values: Map<String, String>): String =
        if (picks(field)) shown(field, values[field.key])?.takeIf { it.usable }?.secretId.orEmpty() else text(field, values).trim()

    /** Whether the person changed anything; what the form started from is no change. */
    fun edited(form: PluginAuthMethod.Fields, values: Map<String, String>): Boolean = form.fields.any {
        values[it.key] != null && value(it, values) != if (picks(it)) current?.endpoints?.get(it.key).orEmpty() else currentText(it).trim()
    }

    /** Whether the form can be sent: what is current is known, and every required field is filled in. */
    fun ready(form: PluginAuthMethod.Fields, values: Map<String, String>): Boolean = current != null && form.fields.all { !it.required || value(it, values).isNotEmpty() }

    /** All the form shows. A blank field is left out, unless it held something: then it is sent empty, which clears it. */
    fun sent(form: PluginAuthMethod.Fields, values: Map<String, String>): Map<String, String> =
        form.fields.associateWith { value(it, values) }.filter { (field, value) -> value.isNotEmpty() || currentText(field).isNotBlank() }.mapKeys { it.key.key }

    companion object {
        /** No endpoints to pick and nothing set up: every field is typed, from blank. */
        val None = SetupFields(EndpointsState.Unsupported)
    }
}
