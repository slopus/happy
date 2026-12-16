package com.slopus.happy.ui.files

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The model viewer as desktop's: every format desktop's modelFormat.ts
 * names by its extension, a model's file read as one, its look sent to the
 * page in desktop's words, and the tool bar's pickers and toggles in a
 * 48 high bar.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ModelViewerTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun everyExtensionDesktopReadsNamesItsFormat() {
        val expected = mapOf(
            "a.glb" to "glb", "a.gltf" to "gltf", "a.STL" to "stl", "a.obj" to "obj", "a.ply" to "ply", "a.fbx" to "fbx",
            "a.3mf" to "3mf", "a.amf" to "amf", "a.dae" to "dae", "a.3ds" to "3ds", "a.usd" to "usd", "a.usda" to "usd",
            "a.usdc" to "usd", "a.usdz" to "usdz", "a.wrl" to "wrl", "a.step" to "step", "a.stp" to "step", "a.iges" to "iges",
            "a.igs" to "iges", "a.brep" to "brep", "a.gcode" to "gcode", "a.pcd" to "pcd", "a.xyz" to "xyz", "a.vtk" to "vtk",
            "a.vtp" to "vtk", "a.vox" to "vox", "a.lwo" to "lwo", "dir/b.kmz" to "kmz",
        )
        for ((path, format) in expected) assertEquals(path, format, ModelFormats.of(path))
        assertEquals("desktop's 28 extensions", 28, ModelFormats.extensions.size)
        assertNull(ModelFormats.of("notes.txt"))
        assertNull("a dot file is no model", ModelFormats.of(".stl"))
    }

    @Test
    fun aModelsFileReadsAsAModelWhateverItsBytes() {
        val ascii = "solid x\nendsolid x\n".toByteArray()
        val load = fileLoadOf("part.stl", ascii)
        assertTrue(load is FileLoad.Model)
        assertEquals("stl", (load as FileLoad.Model).format)
        assertTrue("an empty one is no model", fileLoadOf("part.stl", ByteArray(0)) is FileLoad.Binary)
        assertTrue(load.bytes() === ascii)
    }

    @Test
    fun theLookGoesToThePageInDesktopsWords() {
        val look = ModelLook(ModelSurface.Wireframe, ModelLighting.Rim, ModelBackdrop.Theme, turntable = true)
        val json = Json.parseToJsonElement(look.json()) as JsonObject
        assertEquals("""{"surface":"wireframe","lighting":"rim","backdrop":"theme","turntable":true,"lightSpin":false}""", json.toString())
        assertEquals(ModelStats(ModelStats.Kind.Points, 12), ModelStats.parse(Json.parseToJsonElement("""{"kind":"points","points":12}""") as JsonObject))
        assertEquals(ModelStats(ModelStats.Kind.Mesh, 3), ModelStats.parse(Json.parseToJsonElement("""{"kind":"mesh","triangles":3}""") as JsonObject))
    }

    @Test
    fun theToolBarIs48HighWithDesktopsPickersAndToggles() {
        var look = ModelLook()
        var resets = 0
        rule.setHappyContent {
            // A phone's bar: its stats are over the frame, not in it.
            ModelTools(look, null, onLook = { look = it }, onReset = { resets++ })
        }
        assertDp("the bar", androidx.compose.ui.unit.Dp(ModelViewerSpec.bar.value + 1f / 3f), rule.node(ModelViewerTags.TOOLS).bounds.height)
        rule.onNodeWithText("Original", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Studio", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("None", useUnmergedTree = true).assertExists()
        val reset = rule.node(ModelViewerTags.RESET).bounds
        assertTrue("every control on a phone's width", reset.right.value <= com.slopus.happy.ui.PHONE_WIDTH + 0.5f)
        rule.node(ModelViewerTags.SURFACE).performClick()
        rule.onNodeWithText("Clay", useUnmergedTree = true).performClick()
        assertEquals(ModelSurface.Clay, look.surface)
        rule.node(ModelViewerTags.TURN).performClick()
        assertTrue(look.turntable)
        rule.node(ModelViewerTags.RESET).performClick()
        assertEquals(1, resets)
    }

    @Test
    fun withoutAWebViewTheViewerSaysWhyInsteadOfDrawing() {
        rule.setHappyContent { ModelViewer(ByteArray(4), "part.stl", "stl") }
        rule.onNodeWithText("part.stl could not be opened", useUnmergedTree = true).assertExists()
    }
}
