package com.slopus.happy.connection

import com.slopus.happy.crypto.CanonicalBase64Url
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.Calendar
import java.util.Locale

/**
 * What this device tells the onboarding chat's agent about its person's languages, place, clock and device
 * (`Happy-Onboarding-Context`, sent on every read), so it can speak to them as they are. Every field is optional:
 * one this device doesn't know is left out, never sent empty or guessed. Nothing here identifies the person or the
 * device; the server adds the IP's country itself. [DeviceOnboardingContext] reads it from Android.
 */
data class OnboardingContext(
    val appLanguage: String? = null,
    val preferredLanguages: List<String> = emptyList(),
    val locale: String? = null,
    val region: String? = null,
    val timeZone: String? = null,
    val utcOffsetMinutes: Int? = null,
    val hourCycle: String? = null,
    val firstDayOfWeek: String? = null,
    val calendar: String? = null,
    val measurementSystem: String? = null,
    val currency: String? = null,
    val store: String? = null,
    val storeCountry: String? = null,
    val simCountry: String? = null,
    val networkCountry: String? = null,
    val osName: String? = "Android",
    val osVersion: String? = null,
    val osBuild: String? = null,
    val androidSdk: Int? = null,
    val deviceModel: String? = null,
    val deviceManufacturer: String? = null,
    val cpuArch: String? = null,
    val cpuCores: Int? = null,
    /** Whole GB, 1–4096, as the server takes it. */
    val memoryGb: Int? = null,
    val appVersion: String? = null,
    /** The versionCode, as text: the server reads it as a string. */
    val appBuild: String? = null,
    val screen: String? = null,
    val appearance: String? = null,
    val textScale: Double? = null,
) {
    /**
     * The fields as the header's JSON object, in this order; when it would be over [limit] bytes the languages go
     * first, from the least preferred, then the last fields.
     */
    fun json(limit: Int = MAX_BYTES): JsonObject {
        val fields = fields()
        var languages = preferredLanguages.mapNotNull(::text).distinct().take(MAX_LANGUAGES)
        var kept = fields.size
        fun build() = JsonObject(
            LinkedHashMap<String, JsonElement>().apply {
                fields.take(kept).forEach { (key, value) ->
                    if (key == LANGUAGES) { if (languages.isNotEmpty()) put(key, JsonArray(languages.map(::JsonPrimitive))) } else put(key, value)
                }
            },
        )
        var body = build()
        while (body.toString().encodeToByteArray().size > limit) {
            if (languages.isNotEmpty()) languages = languages.dropLast(1) else kept -= 1
            body = build()
        }
        return body
    }

    /** The header's value: base64url, no padding, of [json]'s UTF-8; null when nothing is known. */
    fun header(): String? = json().takeIf { it.isNotEmpty() }?.let { CanonicalBase64Url.encode(it.toString().encodeToByteArray()) }

    /** Each known field, in the order they are kept; the languages as a placeholder [json] fills. */
    private fun fields(): List<Pair<String, JsonElement>> = buildList {
        fun put(key: String, value: String?) = text(value)?.let { add(key to JsonPrimitive(it)) }
        fun put(key: String, value: Number?) = value?.takeIf { it.toDouble().isFinite() }?.let { add(key to JsonPrimitive(it)) }
        put("app_language", appLanguage)
        add(LANGUAGES to JsonPrimitive(""))
        put("locale", locale)
        put("region", region?.let(::country))
        put("time_zone", timeZone)
        put("utc_offset_minutes", utcOffsetMinutes?.takeIf { it in -720..840 })
        put("hour_cycle", hourCycle?.takeIf { it in HOUR_CYCLES })
        put("first_day_of_week", firstDayOfWeek?.takeIf { it in WEEKDAYS })
        put("calendar", calendar)
        put("measurement_system", measurementSystem?.takeIf { it in MEASUREMENT_SYSTEMS })
        put("currency", currency?.trim()?.uppercase(Locale.ROOT)?.takeIf { CURRENCY.matches(it) })
        put("store", store?.takeIf { it in STORES })
        put("store_country", storeCountry?.let(::country))
        put("sim_country", simCountry?.let(::country))
        put("network_country", networkCountry?.let(::country))
        put("os_name", osName)
        put("os_version", osVersion)
        put("os_build", osBuild)
        put("android_sdk", androidSdk?.takeIf { it > 0 })
        put("device_model", deviceModel)
        put("device_manufacturer", deviceManufacturer)
        put("cpu_arch", cpuArch)
        put("cpu_cores", cpuCores?.takeIf { it > 0 })
        put("memory_gb", memoryGb?.takeIf { it in 1..4096 })
        put("app_version", appVersion)
        put("app_build", appBuild)
        put("screen", screen)
        put("appearance", appearance?.takeIf { it in APPEARANCES })
        put("text_scale", textScale?.takeIf { it > 0 })
    }

    companion object {
        /** The most bytes of JSON the header carries, before its encoding. */
        const val MAX_BYTES = 4096

        /** The longest any one string is. */
        const val MAX_TEXT = 64
        const val MAX_LANGUAGES = 8
        private const val LANGUAGES = "preferred_languages"

        private val HOUR_CYCLES = setOf("h12", "h23")
        private val WEEKDAYS = listOf("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
        private val MEASUREMENT_SYSTEMS = setOf("metric", "us", "uk")
        private val STORES = setOf("play", "dev", "sideload")
        private val APPEARANCES = setOf("light", "dark")
        private val COUNTRY = Regex("[A-Z]{2}")
        private val CURRENCY = Regex("[A-Z]{3}")

        /** A string as the header takes one: no control characters, trimmed, at most [MAX_TEXT]; null when nothing is left. */
        internal fun text(value: String?): String? = value?.filterNot(Char::isISOControl)?.trim()?.take(MAX_TEXT)
            ?.dropLastWhile(Char::isHighSurrogate)?.trimEnd()?.takeIf { it.isNotEmpty() && it != "und" }

        /** An ISO 3166 alpha-2 country, uppercased (`us` → `US`); null for a blank or anything else (`419`). */
        internal fun country(value: String): String? = value.trim().uppercase(Locale.ROOT).takeIf(COUNTRY::matches)

        /** [Calendar.getFirstDayOfWeek] (1 Sunday … 7 Saturday) by name. */
        fun weekday(firstDayOfWeek: Int): String? = WEEKDAYS.getOrNull(firstDayOfWeek - Calendar.SUNDAY)

        /** An ICU calendar type by its CLDR id: ICU says `gregorian` and `ethiopic-amete-alem` where CLDR says `gregory` and `ethioaa`. */
        fun calendar(icuType: String?): String? = when (val type = icuType?.trim()?.lowercase(Locale.ROOT)) {
            null, "" -> null
            "gregorian" -> "gregory"
            "ethiopic-amete-alem" -> "ethioaa"
            else -> type
        }

        /** Where the app came from: Play's installer, a debug build, or anything else. */
        fun store(installer: String?, debug: Boolean): String = when {
            debug -> "dev"
            installer == PLAY_STORE -> "play"
            else -> "sideload"
        }

        const val PLAY_STORE = "com.android.vending"

        /** The screen in dp at its density, `411x891@2.625`. */
        fun screen(widthPx: Int, heightPx: Int, density: Float): String? {
            if (widthPx <= 0 || heightPx <= 0 || density <= 0f) return null
            val scale = density.toBigDecimal().stripTrailingZeros().toPlainString()
            return "${Math.round(widthPx / density)}x${Math.round(heightPx / density)}@$scale"
        }

        /** Bytes of memory in whole GB, rounded, at least 1. */
        fun gigabytes(bytes: Long): Int? = bytes.takeIf { it > 0 }?.let { Math.round(it / 1e9).toInt().coerceAtLeast(1) }
    }
}
