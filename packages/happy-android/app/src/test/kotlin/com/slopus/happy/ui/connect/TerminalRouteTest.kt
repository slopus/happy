package com.slopus.happy.ui.connect

import kotlinx.serialization.Serializable
import org.junit.Assert.assertTrue
import org.junit.Test

class TerminalRouteTest {
    @Test fun pairingStartMatchesTheNavigationEnumKeepRule() {
        // Navigation looks up the enum by its serialized name when building the graph.
        val type = TerminalRoute().start.javaClass
        assertTrue("R8 must keep ${type.name} for Navigation", type.isAnnotationPresent(Serializable::class.java))
    }
}
