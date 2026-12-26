package com.slopus.happy.connection

import android.app.ActivityManager
import android.content.Context
import android.content.res.Configuration
import android.icu.util.LocaleData
import android.icu.util.ULocale
import android.os.Build
import android.os.LocaleList
import android.telephony.TelephonyManager
import android.text.format.DateFormat
import com.slopus.happy.BuildConfig
import com.slopus.happy.agent.UserEnvironment
import com.slopus.happy.model.settings.LanguageController
import java.util.Currency
import java.util.Locale
import java.util.TimeZone

/**
 * [OnboardingContext] as this device has it now. [appLanguage]: the UI's language (the per-app pick, else the
 * system's resolved), null for the resources' own. Every read is cheap and local; the Play country is asked once
 * ([PlayCountry]) and sent from the read after it answers. A read that throws leaves its field out.
 */
class DeviceOnboardingContext(context: Context, private val appLanguage: () -> String? = { null }) {
    private val context = context.applicationContext
    private val playCountry = PlayCountry(this.context)
    private val installer: String? by lazy { runCatching { installer() }.getOrNull() }

    /** The header's value now; null when nothing is known. */
    fun header(): String? = runCatching { current().header() }.getOrNull()

    fun current(): OnboardingContext {
        val configuration = context.resources.configuration
        val format = Locale.getDefault(Locale.Category.FORMAT)
        val environment = runCatching {
            UserEnvironment.of(
                kind = null, zone = TimeZone.getDefault(), locale = format,
                languages = LocaleList.getDefault().let { list -> List(list.size()) { list[it] } },
                twentyFourHour = DateFormat.is24HourFormat(context),
            )
        }.getOrNull()
        // The device's region: the app's language may come with none of its own.
        val region = (LanguageController.systemLocaleList(context).firstOrNull()?.country?.takeIf { it.isNotBlank() } ?: format.country).takeIf { it.isNotBlank() }
        val regional = region?.let { Locale.Builder().setLocale(format).setRegion(it).build() } ?: format
        val icu = runCatching { android.icu.util.Calendar.getInstance(ULocale.forLocale(regional)) }.getOrNull()
        val telephony = context.getSystemService(TelephonyManager::class.java)
        val metrics = context.resources.displayMetrics
        val store = OnboardingContext.store(installer, BuildConfig.DEBUG)
        return OnboardingContext(
            appLanguage = appLanguage() ?: configuration.locales.takeIf { !it.isEmpty }?.get(0)?.toLanguageTag(),
            preferredLanguages = environment?.languages.orEmpty(),
            locale = environment?.locale,
            region = region,
            timeZone = environment?.timeZone,
            utcOffsetMinutes = environment?.utcOffsetMinutes,
            hourCycle = environment?.hourCycle,
            firstDayOfWeek = OnboardingContext.weekday(icu?.firstDayOfWeek ?: java.util.Calendar.getInstance(regional).firstDayOfWeek),
            calendar = OnboardingContext.calendar(icu?.type) ?: environment?.calendar ?: "gregory",
            measurementSystem = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) runCatching { measurement(regional) }.getOrNull() else null,
            currency = region?.let { runCatching { Currency.getInstance(regional)?.currencyCode }.getOrNull() },
            store = store,
            storeCountry = playCountry.get(),
            simCountry = runCatching { telephony?.simCountryIso }.getOrNull(),
            networkCountry = runCatching { telephony?.networkCountryIso }.getOrNull(),
            osVersion = Build.VERSION.RELEASE,
            osBuild = Build.DISPLAY,
            androidSdk = Build.VERSION.SDK_INT,
            deviceModel = Build.MODEL,
            deviceManufacturer = Build.MANUFACTURER,
            cpuArch = Build.SUPPORTED_ABIS.firstOrNull(),
            cpuCores = Runtime.getRuntime().availableProcessors(),
            memoryGb = runCatching {
                ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java)?.getMemoryInfo(it) }.totalMem
            }.getOrNull()?.let(OnboardingContext::gigabytes),
            appVersion = BuildConfig.VERSION_NAME,
            appBuild = BuildConfig.VERSION_CODE.toString(),
            screen = OnboardingContext.screen(metrics.widthPixels, metrics.heightPixels, metrics.density),
            appearance = if (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES) "dark" else "light",
            textScale = configuration.fontScale.toDouble().takeIf { it > 0 }?.let { Math.round(it * 100) / 100.0 },
        )
    }

    private fun installer(): String? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
    } else {
        @Suppress("DEPRECATION") context.packageManager.getInstallerPackageName(context.packageName)
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.P)
    private fun measurement(locale: Locale): String? = when (LocaleData.getMeasurementSystem(ULocale.forLocale(locale))) {
        LocaleData.MeasurementSystem.SI -> "metric"
        LocaleData.MeasurementSystem.US -> "us"
        LocaleData.MeasurementSystem.UK -> "uk"
        else -> null
    }
}
