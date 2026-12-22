package com.slopus.happy.text

import android.content.res.Resources
import android.icu.text.ListFormatter
import androidx.annotation.PluralsRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.platform.LocalResources
import com.slopus.happy.R

/**
 * happy-app's words for [count] from a generated `<plurals>`: the number's
 * own string where a catalog spells it out (`count === 1` in Japanese, which
 * Android files under `other`), else the plural for the locale's category.
 * [args] are the format arguments in the catalog function's parameter order,
 * including [count] itself (`plural(R.plurals.time_minutes_ago, n, n)`).
 */
fun Resources.plural(@PluralsRes id: Int, count: Int, vararg args: Any): String {
    val exact = pluralExactNumbers[id]?.get(count)
    return if (exact != null) getString(exact, *args) else getQuantityString(id, count, *args)
}

/** [Resources.plural] in composition, recomposed on a configuration change. */
@Composable
@ReadOnlyComposable
fun pluralResource(@PluralsRes id: Int, count: Int, vararg args: Any): String {
    return LocalResources.current.plural(id, count, *args)
}

/** Both compact token formatters abbreviate thousands in Russian and Polish.
 * A rounded amount like “1,2 тыс.” takes “токенов” even when the exact count ends in 21. */
internal fun Resources.compactTokenCount(count: Long, amount: String): String =
    if (count >= 1_000L) getString(R.string.usage_tokens_compact, amount)
    else plural(R.plurals.usage_tokens_count, count.toInt(), amount)

/**
 * [items] as a list in this configuration's language: "Ada, Grace and Alan" in
 * English, "Ada、Grace和Alan" in Chinese ([ListFormatter]). For names and
 * other words people read; a field's or a machine's comma list stays as it is.
 */
fun Resources.list(items: List<String>): String = ListFormatter.getInstance(configuration.locales[0]).format(items)

/** [Resources.list] in composition. */
@Composable
@ReadOnlyComposable
fun listResource(items: List<String>): String = LocalResources.current.list(items)
