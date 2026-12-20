package com.slopus.happy.ui.home

import java.time.Instant
import java.time.ZoneId
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.util.Locale

private const val DAY_MS = 24L * 60 * 60 * 1000

/**
 * sessionListTimestamp.ts: the clock for the last 24 hours, the weekday for
 * the week behind that, then the month and day in two digits each, with a
 * two-digit year outside this year, in [locale]'s order and separators
 * (09/01 and 12/31/25 in the US, 01.09 and 31.12.25 in Russia). Elapsed
 * time sets the first boundary, so a Sunday-night session doesn't turn into
 * "Sun" a few minutes after midnight.
 */
fun formatSessionListTimestamp(
    timestamp: Long,
    now: Long = System.currentTimeMillis(),
    zone: ZoneId = ZoneId.systemDefault(),
    locale: Locale = Locale.getDefault(),
): String {
    val date = Instant.ofEpochMilli(timestamp).atZone(zone)
    val age = now - timestamp
    if (age < DAY_MS) return DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(date)
    if (age < 7 * DAY_MS) return DateTimeFormatter.ofPattern("EEE", locale).format(date)
    val thisYear = Instant.ofEpochMilli(now).atZone(zone).year
    return DateTimeFormatter.ofPattern(numericDatePattern(locale, withYear = date.year != thisYear), locale).format(date)
}

/** [locale]'s short numeric date with two-digit fields (`MM/dd/yy` in the US), without the year unless [withYear]. */
internal fun numericDatePattern(locale: Locale, withYear: Boolean): String {
    val short = DateTimeFormatterBuilder.getLocalizedDateTimePattern(FormatStyle.SHORT, null, IsoChronology.INSTANCE, locale)
    val pattern = short.replace(Regex("M+"), "MM").replace(Regex("d+"), "dd").replace(Regex("[yu]+"), "yy")
    return if (withYear) pattern else pattern.replace(Regex("""^yy[^A-Za-z']*|[^A-Za-z']*yy$"""), "")
}

/** `new Date(timestamp).toLocaleString()`: the date and the time with seconds, in the user's locale. */
fun formatLocaleDateTime(timestamp: Long, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT, FormatStyle.MEDIUM).withLocale(locale).format(Instant.ofEpochMilli(timestamp).atZone(zone))
