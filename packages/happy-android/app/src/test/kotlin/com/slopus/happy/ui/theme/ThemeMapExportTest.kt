package com.slopus.happy.ui.theme

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * `theme-map.android.json` (packages/happy-android): every role of the
 * bundled `happy-theme-v1.json`, the fields that draw it ([ThemeRoleMap]) and
 * its default light and dark values, as the preview harness reads it. A
 * field whose own values differ from the role's defaults carries them.
 * Written by this test: when it is stale the test rewrites it and fails, so
 * the new file gets committed.
 */
class ThemeMapExportTest {
    private val roles: List<JsonObject> by lazy {
        Json.parseToJsonElement(File("src/main/assets/happy-theme-v1.json").readText()).jsonObject["roles"]!!.jsonArray.map { it.jsonObject }
    }

    private fun normal(hex: String) = ThemeSettings.hex(ThemeSettings.color(hex)!!)

    @Test
    fun `every mapped field names a role of the contract, and no excluded one`() {
        val names = roles.map { it["role"]!!.jsonPrimitive.content }.toSet()
        assertEquals(144, names.size)
        val mapped = ThemeRoleMap.fields.map { it.role } + ThemeRoleMap.tokens.map { it.role }
        for (role in mapped) {
            assertTrue("$role is not a role", role in names)
            assertTrue("$role must not be themed", listOf("permission-", "box-error-", "box-warning-").none(role::startsWith))
        }
        val fieldNames = ThemeRoleMap.fields.map { it.name } + ThemeRoleMap.tokens.map { it.name }
        assertEquals(fieldNames.size, fieldNames.toSet().size)
    }

    @Test
    fun `every field takes its role's colour`() {
        val all = ThemeRoleMap.fields.map { it.role }.toSet() + ThemeRoleMap.tokens.map { it.role }
        val marker = androidx.compose.ui.graphics.Color(0xFF123456)
        for (dark in listOf(false, true)) {
            val colors = ThemeRoleMap.themed(CustomTheme("t", "T", dark, all.associateWith { marker }), dark)
            for (field in ThemeRoleMap.fields) assertEquals(field.name, marker, field.get(colors))
            for (token in ThemeRoleMap.tokens) assertEquals(token.name, marker, token.of(colors))
        }
    }

    @OptIn(ExperimentalSerializationApi::class)
    @Test
    fun `theme-map android json is current`() {
        val out = buildJsonObject {
            put("version", 1)
            put("platform", "android")
            put("roles", JsonObject(roles.associate { role ->
                val name = role["role"]!!.jsonPrimitive.content
                val light = normal(role["light"]!!.jsonPrimitive.content)
                val dark = normal(role["dark"]!!.jsonPrimitive.content)
                val tokens = ThemeRoleMap.fields.filter { it.role == name }.map { field ->
                    token(field.name, ThemeSettings.hex(field.get(LightColors)), ThemeSettings.hex(field.get(DarkColors)), light, dark)
                } + ThemeRoleMap.tokens.filter { it.role == name }.map { token ->
                    token(token.name, ThemeSettings.hex(token.light), ThemeSettings.hex(token.dark), light, dark)
                }
                name to buildJsonObject {
                    put("tokens", JsonArray(tokens))
                    put("light", light)
                    put("dark", dark)
                }
            }))
        }
        val text = Json { prettyPrint = true; prettyPrintIndent = "  " }.encodeToString(JsonElement.serializer(), out) + "\n"
        val file = File("../theme-map.android.json")
        if (file.takeIf { it.exists() }?.readText() == text) return
        file.writeText(text)
        fail("theme-map.android.json was stale and has been rewritten: commit it")
    }

    private fun token(name: String, ownLight: String, ownDark: String, light: String, dark: String): JsonElement =
        if (ownLight == light && ownDark == dark) JsonPrimitive(name)
        else buildJsonObject {
            put("name", name)
            put("light", ownLight)
            put("dark", ownDark)
        }
}
