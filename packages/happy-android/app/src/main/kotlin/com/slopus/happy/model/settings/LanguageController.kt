package com.slopus.happy.model.settings

import android.app.LocaleManager
import android.content.Context
import android.content.SharedPreferences
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale

/**
 * The UI language: the system's (the device's locales, resolved to one of
 * [Languages.supported]) unless the person picked one for Happy.
 *
 * The pick is Android's per-app language ([LocaleManager.setApplicationLocales];
 * AppCompat's wrapper needs an AppCompatActivity, which this app hasn't), so
 * on Android 13+ it is the same setting as the system's App info > Language
 * page (res/xml/locales_config.xml lists the thirteen), and a change made there
 * reaches the app when its activity is recreated ([refresh]). Before Android
 * 13 the platform keeps no per-app language, so the pick is kept in [prefs].
 *
 * [language] drives a configuration override around the Compose UI
 * (`LocalizedContent`), so a pick applies at once on every API level.
 */
class LanguageController(
    context: Context,
    prefs: SharedPreferences,
    private val systemLocales: () -> List<Locale> = { systemLocaleList(context) },
    private val appLocales: AppLocales = AppLocales.Platform(context, prefs),
) {
    private val picked = MutableStateFlow(Languages.byCode(appLocales.read())?.code)
    private val state = MutableStateFlow(resolve(picked.value))
    private val formats = MutableStateFlow(localeOf(state.value))

    /** The language the UI is in now. */
    val language: StateFlow<Language> = state.asStateFlow()

    /**
     * The locale the UI is in: [language], with the device's region when the
     * device speaks it too (English on an en-GB phone keeps British dates).
     * Also the process's default locale, so formatting outside Compose
     * (`Locale.getDefault()`, `String.format`) follows the app's language.
     */
    val locale: StateFlow<Locale> = formats.asStateFlow()

    init {
        Locale.setDefault(formats.value)
    }

    /** The person's pick, or null for the system's language. */
    val selected: StateFlow<String?> = picked.asStateFlow()

    /** [code] (null for the system's language) for this device, at once. */
    fun select(code: String?) {
        val known = Languages.byCode(code)?.code
        picked.value = known
        update()
        appLocales.write(known)
    }

    /**
     * Reads the pick and the device's locales again: the system's settings may
     * have changed either while the activity was away.
     */
    fun refresh() {
        picked.value = Languages.byCode(appLocales.read())?.code
        update()
    }

    private fun update() {
        state.value = resolve(picked.value)
        formats.value = localeOf(state.value)
        Locale.setDefault(formats.value)
    }

    /** [language] (its script too) with the region of the first device locale in that language. */
    private fun localeOf(language: Language): Locale {
        val region = systemLocales().firstOrNull { it.language == language.locale.language }?.country.orEmpty()
        if (region.isEmpty()) return language.locale
        return runCatching { Locale.Builder().setLocale(language.locale).setRegion(region).build() }.getOrDefault(language.locale)
    }

    /** The device's locales, for "System (…)". */
    fun deviceLocales(): List<Locale> = systemLocales()

    private fun resolve(preferred: String?) = Languages.resolve(preferred, systemLocales())

    /** Where the per-app language is kept. */
    interface AppLocales {
        /** The picked language's tag, or null for the system's. */
        fun read(): String?
        fun write(code: String?)

        /** The platform's per-app locales on Android 13+, [prefs] before. */
        class Platform(context: Context, private val prefs: SharedPreferences) : AppLocales {
            private val manager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) context.getSystemService(LocaleManager::class.java) else null

            override fun read(): String? {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && manager != null) {
                    // An earlier version kept the pick in prefs as well; the platform's is the one the system shows.
                    return manager.applicationLocales.takeIf { !it.isEmpty }?.get(0)?.let(::tagOf)
                }
                return prefs.getString(KEY_PREFERRED, null)
            }

            override fun write(code: String?) {
                prefs.edit().apply { if (code == null) remove(KEY_PREFERRED) else putString(KEY_PREFERRED, code) }.apply()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    manager?.applicationLocales = if (code == null) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(code)
                }
            }

            /** A locale as one of [Languages]' codes where it is one (`zh-Hant-TW` → `zh-Hant`), else its tag. */
            private fun tagOf(locale: Locale): String {
                val resolved = Languages.resolve(null, listOf(locale))
                return if (resolved.code == Languages.DEFAULT && locale.language != Languages.DEFAULT) locale.toLanguageTag() else resolved.code
            }
        }
    }

    companion object {
        const val PREFS_NAME = "language"
        private const val KEY_PREFERRED = "preferredLanguage"

        /**
         * The system's locales, not the app's override (expo-localization's getLocales).
         * On Android 13+ the platform puts the per-app language into
         * `Resources.getSystem()` as well, so only [LocaleManager] still has the device's.
         */
        fun systemLocaleList(context: Context): List<Locale> {
            val locales = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.getSystemService(LocaleManager::class.java)?.systemLocales ?: Resources.getSystem().configuration.locales
            } else {
                Resources.getSystem().configuration.locales
            }
            return (0 until locales.size()).map { locales[it] }
        }
    }
}
