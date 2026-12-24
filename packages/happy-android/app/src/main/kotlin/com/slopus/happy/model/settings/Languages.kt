package com.slopus.happy.model.settings

import java.util.Locale

/** One of happy-app's UI languages (text/_all.ts `SUPPORTED_LANGUAGES`). */
data class Language(val code: String, val nativeName: String, val englishName: String) {
    /** The locale whose resources hold this language's strings. */
    val locale: Locale get() = Locale.forLanguageTag(code)
}

object Languages {
    /** _all.ts's order, then the languages added since (packages/happy-i18n catalogs.mjs). */
    val supported = listOf(
        Language("en", "English", "English"),
        Language("ru", "Русский", "Russian"),
        Language("pl", "Polski", "Polish"),
        Language("es", "Español", "Spanish"),
        Language("it", "Italiano", "Italian"),
        Language("pt", "Português", "Portuguese"),
        Language("ca", "Català", "Catalan"),
        Language("zh-Hans", "中文(简体)", "Chinese (Simplified)"),
        Language("zh-Hant", "中文(繁體)", "Chinese (Traditional)"),
        Language("ja", "日本語", "Japanese"),
        Language("de", "Deutsch", "German"),
        Language("ko", "한국어", "Korean"),
        Language("fr", "Français", "French"),
    )

    const val DEFAULT = "en"

    fun byCode(code: String?): Language? = supported.firstOrNull { it.code == code }

    /**
     * The language index.ts picks: [preferred] if supported, else the first
     * device locale it has (Chinese by script, simplified when the script is
     * unknown), else English.
     */
    fun resolve(preferred: String?, deviceLocales: List<Locale>): Language {
        byCode(preferred)?.let { return it }
        for (locale in deviceLocales) {
            val language = locale.language.ifEmpty { continue }
            if (language == "zh") {
                return when (locale.script) {
                    "Hant" -> byCode("zh-Hant")!!
                    else -> byCode("zh-Hans")!!
                }
            }
            byCode(language)?.let { return it }
        }
        return byCode(DEFAULT)!!
    }

    /**
     * The name "System" shows: the language the device's locales resolve to,
     * as Android picks resources (the first supported one in the list).
     */
    fun detectedName(deviceLocales: List<Locale>): String = resolve(null, deviceLocales).nativeName
}
