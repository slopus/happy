package com.slopus.happy

import android.util.AtomicFile
import androidx.core.util.readText
import androidx.core.util.writeText
import com.slopus.happy.analytics.WelcomeVariant
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

/** One uniform draw per install. Read off the UI thread while building the application graph. */
internal fun welcomeAssignment(noBackupDir: File, draw: () -> WelcomeVariant = { WelcomeVariant.entries.random() }): WelcomeVariant {
    val file = AtomicFile(File(noBackupDir, "welcome-variant"))
    return try {
        val saved = try { file.readText() } catch (_: FileNotFoundException) { null }
        WelcomeVariant.entries.firstOrNull { it.wire == saved } ?: run {
            val variant = draw()
            file.writeText(variant.wire)
            variant
        }
    } catch (_: IOException) {
        // Keep the original welcome usable even when storage is unavailable.
        WelcomeVariant.Classic
    }
}
