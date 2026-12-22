package com.slopus.happy.connection

import com.slopus.happy.crypto.CanonicalBase64Url
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `Happy-Onboarding-Context`: base64url of a UTF-8 JSON object of what is known, at most 4096 bytes. */
class OnboardingContextTest {
    private fun decode(header: String?): JsonObject =
        Json.parseToJsonElement(CanonicalBase64Url.decode(requireNotNull(header))!!.decodeToString()) as JsonObject

    private val pixel = OnboardingContext(
        appLanguage = "en", preferredLanguages = listOf("en-US", "de-DE"), locale = "en-US", region = "US",
        timeZone = "America/Los_Angeles", utcOffsetMinutes = -480, hourCycle = "h12", firstDayOfWeek = "sunday",
        calendar = "gregory", measurementSystem = "us", currency = "USD", store = "play", storeCountry = "US",
        simCountry = "us", networkCountry = "us", osVersion = "16", osBuild = "BP2A.250605.031", androidSdk = 36,
        deviceModel = "Pixel 9 Pro", deviceManufacturer = "Google", cpuArch = "arm64-v8a", cpuCores = 8, memoryGb = 16,
        appVersion = "2026.12.5", appBuild = "482", screen = "411x914@2.625", appearance = "dark", textScale = 1.15,
    )

    @Test fun everyKnownFieldIsSentInSnakeCase() {
        val header = pixel.header()!!
        assertTrue(header.matches(Regex("[A-Za-z0-9_-]+")))
        assertFalse(header.endsWith("="))
        val body = decode(header)
        assertEquals("Android", body["os_name"]?.jsonPrimitive?.content)
        assertEquals(JsonArray(listOf(JsonPrimitive("en-US"), JsonPrimitive("de-DE"))), body["preferred_languages"])
        assertEquals(JsonPrimitive(-480), body["utc_offset_minutes"])
        assertEquals("US", body["sim_country"]?.jsonPrimitive?.content)
        assertEquals(JsonPrimitive(16), body["memory_gb"])
        assertEquals(JsonPrimitive("482"), body["app_build"])
        assertEquals("411x914@2.625", body["screen"]?.jsonPrimitive?.content)
        assertEquals(29, body.size)
    }

    @Test fun whatIsUnknownBlankOrMalformedIsLeftOut() {
        val body = decode(
            OnboardingContext(
                appLanguage = "  ", locale = " en-GB\n", region = "419", simCountry = "", networkCountry = "gb",
                currency = "eur", hourCycle = "h24", store = "amazon", deviceModel = "und", cpuCores = 0, textScale = Double.NaN,
                preferredLanguages = listOf("", "en-GB", "en-GB"),
            ).header(),
        )
        assertEquals(
            mapOf("preferred_languages" to JsonArray(listOf(JsonPrimitive("en-GB"))), "locale" to JsonPrimitive("en-GB"),
                "currency" to JsonPrimitive("EUR"), "network_country" to JsonPrimitive("GB"), "os_name" to JsonPrimitive("Android")),
            body.toMap(),
        )
        assertNull(OnboardingContext(osName = null).header())
    }

    @Test fun stringsAreTrimmedTo64AndLanguagesTo8() {
        val body = decode(OnboardingContext(deviceModel = "x".repeat(100), preferredLanguages = (1..12).map { "l$it" }).header())
        assertEquals(64, body["device_model"]!!.jsonPrimitive.content.length)
        assertEquals((1..8).map { JsonPrimitive("l$it") }, body["preferred_languages"] as JsonArray)
        // A surrogate pair is never cut in half.
        assertEquals("a".repeat(63), OnboardingContext.text("a".repeat(63) + "😀"))
    }

    @Test fun anOversizedBodyDropsLanguagesThenTheLastFields() {
        val long = "中".repeat(64)
        val huge = OnboardingContext(
            appLanguage = long, preferredLanguages = List(8) { "$it$long".take(64) }, locale = long, timeZone = long, calendar = long,
            osVersion = long, osBuild = long, deviceModel = long, deviceManufacturer = long, cpuArch = long, appVersion = long,
            screen = long, store = "play",
        )
        // Every field at its longest still fits the real limit.
        assertTrue(huge.json().toString().encodeToByteArray().size <= OnboardingContext.MAX_BYTES)
        val json = huge.json(limit = 3200)
        assertTrue(json.toString().encodeToByteArray().size <= 3200)
        assertTrue((json["preferred_languages"] as JsonArray).size < 8)
        assertEquals(long, json["app_language"]!!.jsonPrimitive.content)
        val tight = huge.json(limit = 1000)
        assertNull(tight["preferred_languages"])
        assertNull(tight["screen"])
        assertEquals(long, tight["app_language"]!!.jsonPrimitive.content)
    }

    @Test fun helpersNameWhatAndroidSays() {
        assertEquals("sunday", OnboardingContext.weekday(java.util.Calendar.SUNDAY))
        assertEquals("monday", OnboardingContext.weekday(java.util.Calendar.MONDAY))
        assertEquals("saturday", OnboardingContext.weekday(java.util.Calendar.SATURDAY))
        assertNull(OnboardingContext.weekday(0))
        assertEquals("gregory", OnboardingContext.calendar("gregorian"))
        assertEquals("ethioaa", OnboardingContext.calendar("ethiopic-amete-alem"))
        assertEquals("islamic-umalqura", OnboardingContext.calendar("islamic-umalqura"))
        assertEquals("play", OnboardingContext.store("com.android.vending", debug = false))
        assertEquals("sideload", OnboardingContext.store(null, debug = false))
        assertEquals("sideload", OnboardingContext.store("com.amazon.venezia", debug = false))
        assertEquals("dev", OnboardingContext.store("com.android.vending", debug = true))
        assertEquals("411x891@3", OnboardingContext.screen(1233, 2673, 3f))
        assertEquals("411x914@2.625", OnboardingContext.screen(1080, 2400, 2.625f))
        assertNull(OnboardingContext.screen(0, 2400, 2.625f))
        assertEquals(8, OnboardingContext.gigabytes(7_512_345_678))
        assertEquals(1, OnboardingContext.gigabytes(400_000_000))
        assertNull(OnboardingContext.gigabytes(0))
        assertNull(decode(OnboardingContext(memoryGb = 5000).header())["memory_gb"])
    }
}
