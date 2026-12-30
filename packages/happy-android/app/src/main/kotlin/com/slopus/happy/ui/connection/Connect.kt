package com.slopus.happy.ui.connection

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import kotlinx.serialization.Serializable

/** The first screen beside an account already here, with a Close ([com.slopus.happy.ui.start.Start]). */
@Serializable data object ConnectRoute

/** The account menu's Connect and Settings' Add ([com.slopus.happy.ui.start.Landing.add]); null where nothing provides it (tests). */
val LocalConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }
