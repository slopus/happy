package com.slopus.happy.model.settings

import com.slopus.happy.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * happy-app components/modelModeOptions.ts: the hardcoded catalogs, in
 * order, with Happy's one-word mode names and agentInput.* descriptions;
 * includeConfiguredModel appending a saved model the list lacks; per-model
 * effort levels.
 */
class ModeOptionsTest {
    private val translate: (Int) -> String = { id -> "string:$id" }

    @Test
    fun permissionModesPerHarness() {
        val claude = ModeOptions.permissionModes("claude", translate)
        assertEquals(listOf("auto", "acceptEdits", "plan", "bypassPermissions", "default"), claude.map { it.key })
        assertEquals(listOf(translate(R.string.mode_name_auto), translate(R.string.mode_name_edits), translate(R.string.mode_name_plan), "Yolo", translate(R.string.mode_name_default)), claude.map { it.name })
        assertEquals("string:${R.string.agent_input_permission_mode_plan}", claude[2].description)
        assertEquals(AgentDefaults.CLI_VERSION_WITH_AUTO, claude[0].sinceCliVersion)
        assertNull(claude[1].sinceCliVersion)

        val codex = ModeOptions.permissionModes("codex", translate)
        assertEquals(listOf("auto", "safe-yolo", "read-only", "yolo", "default"), codex.map { it.key })
        assertEquals(listOf(translate(R.string.mode_name_auto), translate(R.string.mode_name_workspace), translate(R.string.mode_name_read), "Yolo", translate(R.string.mode_name_default)), codex.map { it.name })
        assertEquals("string:${R.string.agent_input_codex_permission_mode_safe_yolo_description}", codex[1].description)

        assertEquals(listOf("yolo", "default"), ModeOptions.permissionModes("gemini", translate).map { it.key })
        assertEquals(listOf("bypassPermissions", "default"), ModeOptions.permissionModes("openclaw", translate).map { it.key })
        // agy's sandboxed default leads.
        val agy = ModeOptions.permissionModes("agy", translate)
        assertEquals(listOf("default", "bypassPermissions"), agy.map { it.key })
        assertEquals("string:${R.string.agent_input_permission_mode_agy_default}", agy[0].description)
        // An unknown flavor gets Claude's.
        assertEquals(claude, ModeOptions.permissionModes(null, translate))
    }

    @Test
    fun modelModesPerHarness() {
        assertEquals(
            listOf(
                "claude-fable-5-2", "claude-fable-5-1", "claude-fable-5", "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5",
                "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5",
            ),
            ModeOptions.modelModes("claude", translate).map { it.key },
        )
        assertEquals(translate(R.string.model_desc_1m_context), ModeOptions.modelModes("claude", translate)[0].description)
        assertEquals(AgentDefaults.CLI_VERSION_WITH_FABLE_5_2, ModeOptions.modelModes("claude", translate)[0].sinceCliVersion)
        assertEquals(
            listOf("claude-opus-5-6", "claude-sonnet-5-6"),
            ModeOptions.modelModes("claude", translate).drop(1).filter { it.sinceCliVersion != null }.map { it.key },
        )
        assertEquals(
            listOf(
                "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna",
                "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna",
            ),
            ModeOptions.modelModes("codex", translate).map { it.key },
        )
        assertEquals(translate(R.string.model_desc_most_capable), ModeOptions.modelModes("codex", translate)[0].description)
        assertNull("GPT-6 Astra is no longer the most capable", ModeOptions.modelModes("codex", translate)[2].description)
        assertEquals(6, ModeOptions.modelModes("gemini", translate).size)
        assertEquals(listOf("default"), ModeOptions.modelModes("openclaw", translate).map { it.key })
        assertEquals("Gemini 4 Neon", ModeOptions.modelModes("agy", translate)[0].name)
    }

    @Test
    fun includeConfiguredModelAppendsSavedModels() {
        val codex = ModeOptions.modelModes("codex", translate)
        assertEquals(ModeOption("my-model", "my-model", translate(R.string.model_desc_custom)), ModeOptions.includeConfiguredModel("codex", codex, "my-model", translate).last())
        assertEquals(codex, ModeOptions.includeConfiguredModel("codex", codex, "gpt-6-sol", translate))
        assertEquals(codex, ModeOptions.includeConfiguredModel("codex", codex, "default", translate))
        assertEquals(codex, ModeOptions.includeConfiguredModel("codex", codex, null, translate))

        val claude = ModeOptions.modelModes("claude", translate)
        assertEquals(ModeOption("claude-sonnet-5", "Sonnet 5", translate(R.string.model_desc_saved)), ModeOptions.includeConfiguredModel("claude", claude, "claude-sonnet-5", translate).last())
        // A saved [1m] key is its 1M-native row.
        assertEquals(claude, ModeOptions.includeConfiguredModel("claude", claude, "claude-opus-5-5[1m]", translate))

        val agy = ModeOptions.modelModes("agy", translate)
        assertEquals(ModeOption("Other", "Other", translate(R.string.model_desc_saved)), ModeOptions.includeConfiguredModel("agy", agy, "Other", translate).last())

        val gemini = ModeOptions.modelModes("gemini", translate)
        assertEquals(gemini, ModeOptions.includeConfiguredModel("gemini", gemini, "gemini-1", translate))
    }

    @Test
    fun fable52OnlyForACliThatRunsIt() {
        val claude = ModeOptions.modelModes("claude", translate)
        assertFalse(ModeOptions.filterModelModesForCli(claude, "1.2.6").any { it.key == "claude-fable-5-2" })
        assertFalse(ModeOptions.filterModelModesForCli(claude, "garbage").any { it.key == "claude-fable-5-2" })
        val before56 = claude.filter { it.key != "claude-opus-5-6" && it.key != "claude-sonnet-5-6" }
        assertEquals(before56, ModeOptions.filterModelModesForCli(claude, "1.2.7-beta.0"))
        assertEquals("an unknown CLI is not gated", claude, ModeOptions.filterModelModesForCli(claude, null))
        assertEquals("a saved pick stays", before56, ModeOptions.filterModelModesForCli(claude, "1.2.6", keeping = "claude-fable-5-2"))
    }

    @Test
    fun claude56OnlyForACliThatRunsIt() {
        val claude = ModeOptions.modelModes("claude", translate)
        val on129 = ModeOptions.filterModelModesForCli(claude, "1.2.9").map { it.key }
        assertFalse("claude-opus-5-6" in on129)
        assertFalse("claude-sonnet-5-6" in on129)
        assertEquals(claude, ModeOptions.filterModelModesForCli(claude, "1.2.10-beta.0"))
        assertEquals(claude, ModeOptions.filterModelModesForCli(claude, "1.2.10"))
        assertTrue(ModeOptions.filterModelModesForCli(claude, "1.2.9", keeping = "claude-opus-5-6").any { it.key == "claude-opus-5-6" })
        assertEquals("5.5 stays the default", "claude-opus-5-5", AgentDefaults.codeDefaults("claude", "1.2.10-beta.0").modelMode)
    }

    @Test
    fun effortLevelsPerModel() {
        assertEquals(translate(R.string.effort_picker_xhigh), ModeOptions.effortDisplayName("xhigh", translate))
        assertEquals("Turbo", ModeOptions.effortDisplayName("turbo", translate))

        assertEquals(listOf(R.string.effort_low, R.string.effort_medium, R.string.effort_high, R.string.effort_picker_xhigh, R.string.effort_picker_max).map(translate), ModeOptions.effortLevelsForModel("claude", "claude-haiku-5-5", translate).map { it.name })
        assertEquals(listOf("low", "medium", "high", "xhigh", "max", "ultra"), ModeOptions.effortLevelsForModel("codex", "gpt-6.2-astra", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh", "max", "ultra"), ModeOptions.effortLevelsForModel("codex", "gpt-6.2-sol", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh", "max", "ultra"), ModeOptions.effortLevelsForModel("codex", "gpt-6.1-sol", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh", "max", "ultra"), ModeOptions.effortLevelsForModel("codex", "gpt-6.1-terra", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh", "max"), ModeOptions.effortLevelsForModel("codex", "gpt-6-luna", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh"), ModeOptions.effortLevelsForModel("codex", "my-model", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh"), ModeOptions.effortLevelsForModel("agy", "Gemini 4 Neon", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high"), ModeOptions.effortLevelsForModel("agy", "Gemini 4 Carbon", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high"), ModeOptions.effortLevelsForModel("agy", "Gemini 4 Argon", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high", "xhigh"), ModeOptions.effortLevelsForModel("agy", "Gemini 4 Hydrogen", translate).map { it.key })
        assertEquals(listOf("low", "medium", "high"), ModeOptions.effortLevelsForModel("agy", "Gemini 3.8 Flash", translate).map { it.key })
        assertEquals(emptyList<ModeOption>(), ModeOptions.effortLevelsForModel("agy", "Orchestrator (Neon)", translate))
        assertEquals(emptyList<ModeOption>(), ModeOptions.effortLevelsForModel("agy", "Orchestrator (Carbon)", translate))
        assertEquals(emptyList<ModeOption>(), ModeOptions.effortLevelsForModel("agy", "GPT-OSS 120B (Medium)", translate))
        assertEquals(emptyList<ModeOption>(), ModeOptions.effortLevelsForModel("gemini", "gemini-2.5-pro", translate))
    }
}
