package com.slopus.happy.model.settings

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

/** The UI language: the system's resolved like text/index.ts, or the per-app pick. */
@RunWith(AndroidJUnit4::class)
class LanguageTest {
    private fun locales(vararg tags: String) = tags.map(Locale::forLanguageTag)

    @Test
    fun resolvesLikeIndexTs() {
        assertEquals("ja", Languages.resolve("ja", locales("ru-RU")).code)
        assertEquals("ru", Languages.resolve(null, locales("ru-RU")).code)
        assertEquals("ru", Languages.resolve("xx", locales("sv-SE", "ru-RU")).code)
        assertEquals("zh-Hant", Languages.resolve(null, locales("zh-Hant-TW")).code)
        assertEquals("zh-Hans", Languages.resolve(null, locales("zh-Hans-CN")).code)
        assertEquals("zh-Hans", Languages.resolve(null, locales("zh-TW")).code)
        for (own in listOf("de", "ko", "fr")) assertEquals(own, Languages.resolve(null, locales("$own-CH", "ru-RU")).code)
        assertEquals("en", Languages.resolve(null, locales("sv-SE", "nl-NL")).code)
        assertEquals("en", Languages.resolve(null, emptyList()).code)
    }

    @Test
    fun detectedNameIsTheLanguageTheDeviceResolvesTo() {
        assertEquals("Русский", Languages.detectedName(locales("ru-RU", "ja")))
        assertEquals("Русский", Languages.detectedName(locales("sv-SE", "ru")))
        assertEquals("中文(简体)", Languages.detectedName(locales("zh-Hans-CN")))
        assertEquals("Français", Languages.detectedName(locales("fr-FR", "ru")))
        assertEquals("English", Languages.detectedName(locales("sv-SE")))
        assertEquals(13, Languages.supported.size)
    }

    /** A pick applies at once and is kept for the next start; null is the system's language again. */
    @Test
    fun aPickAppliesAtOnceAndIsKept() {
        val default = Locale.getDefault()
        try {
            val context = ApplicationProvider.getApplicationContext<Context>()
            val prefs = context.getSharedPreferences(LanguageController.PREFS_NAME, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
            val stored = object : LanguageController.AppLocales {
                var code: String? = null
                override fun read() = code
                override fun write(code: String?) { this.code = code }
            }
            val controller = LanguageController(context, prefs, { locales("en-GB") }, stored)
            assertEquals("en", controller.language.value.code)
            assertEquals(null, controller.selected.value)
            assertEquals("the device's region stays", Locale.forLanguageTag("en-GB"), controller.locale.value)

            controller.select("ja")
            assertEquals("ja", controller.language.value.code)
            assertEquals("ja", controller.selected.value)
            assertEquals("formatting follows", Locale.forLanguageTag("ja"), Locale.getDefault())
            assertEquals("ja", LanguageController(context, prefs, { locales("en-GB") }, stored).language.value.code)

            stored.code = "pl"
            controller.refresh()
            assertEquals("a change in the system's settings", "pl", controller.language.value.code)

            controller.select(null)
            assertEquals("en", controller.language.value.code)
            assertEquals(null, stored.code)
        } finally {
            Locale.setDefault(default)
        }
    }
}
