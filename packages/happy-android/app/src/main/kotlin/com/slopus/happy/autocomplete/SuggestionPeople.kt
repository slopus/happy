package com.slopus.happy.autocomplete

import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.references.HappyMarkdownLinks
import com.slopus.happy.references.HappyReferences

/** happyAgentMentionPlaces.ts `MENTION_PLACES_LIMIT`: one `@` word offers at most this many people. */
const val PEOPLE_LIMIT = 5

/**
 * The people an `@` word names, as desktop's happyAgentMentionPlaces.ts
 * offers them: the team in its own (name) order, [self] left out, each
 * whose name holds [query] in any letter case, at most [limit]. A blank
 * query offers the first of them.
 */
fun searchPeople(people: Collection<TeamUser>, query: String, self: String?, limit: Int = PEOPLE_LIMIT): List<TeamUser> {
    val needle = query.trim().lowercase()
    return people.asSequence()
        .filter { it.id != self && it.name.isNotBlank() && it.name.lowercase().contains(needle) }
        .take(limit)
        .toList()
}

/**
 * How the draft names [user]: `[Name](happy://users/<id>)`, the reference
 * agents write and every client reads as "@Name", labelled with the name so
 * it reads on any surface that can't look it up. In a task's chat, sending it
 * brings them in (API.md, "Mentioning from a message"). Null for an ID the
 * grammar can't carry.
 */
fun mentionMarkdown(user: TeamUser): String? {
    val url = runCatching { HappyUrls.format(HappyLink.Reference(HappyReferenceKind.User, user.id)) }.getOrNull() ?: return null
    val label = HappyReferences.label(user.name)
    return if (label.isEmpty()) null else "[$label]($url)"
}

/** A person's mention in a draft (or, in the composer, any Happy link's chip): [start] to [end] of its Markdown, shown as [shown] ("@Name", "#name"). */
data class DraftMention(val start: Int, val end: Int, val shown: String)

/**
 * The people [draft] mentions: each labelled `happy://users/…` link is "@"
 * and its label, everything else stays as written. A link with no words is
 * left as its Markdown.
 */
fun draftMentions(draft: String): List<DraftMention> {
    if (!draft.contains("happy:", ignoreCase = true)) return emptyList()
    return HappyMarkdownLinks.matches(draft).mapNotNull { match ->
        if (match.image || !HappyReferences.mention(match.url)) return@mapNotNull null
        val name = HappyReferences.label(match.label).removePrefix("@")
        if (name.isEmpty()) null else DraftMention(match.start, match.end, "@$name")
    }
}

/**
 * What the composer shows as one chip in [draft] (desktop's
 * composerDraftParse): every labelled Happy link, however it is addressed: a
 * `happy://` one, a link.happy.page share link, or a Happy Cloud server's web
 * link, which is what Share writes. A channel reads "#name", everything else
 * "@Name". Read from the Markdown alone, so an old draft, one synced from
 * another app and a pasted link are chips too. [here] says whether a link
 * locked to a server names this one: another server's stays as written, as do
 * an ordinary web link, a link with no words, a picture and anything in code.
 * Display only: what is saved and sent stays the Markdown.
 */
fun composerMentions(draft: String, here: (HappyUrl) -> Boolean = HERE_UNLOCKED): List<DraftMention> =
    HappyMarkdownLinks.matches(draft).mapNotNull { match ->
        if (match.image) return@mapNotNull null
        val mark = HappyReferences.composerMention(match.url, here) ?: return@mapNotNull null
        val label = chipLabel(match.label)
        // A channel shared by its page is titled "#general": its own mark is enough.
        val shown = if (label.length > 1 && label.startsWith("#")) label else label.removePrefix(mark.toString()).let { if (it.isEmpty()) "" else "$mark$it" }
        if (shown.isEmpty()) null else DraftMention(match.start, match.end, shown)
    }

/** Where nobody says which server this is: a link locked to one is never taken for this one's. */
val HERE_UNLOCKED: (HappyUrl) -> Boolean = { !it.locked }

/** A link's label as the words it reads as, on one line: Markdown's escapes undone (`Q3 \\[draft\\]` is "Q3 [draft]"), its strong and code marks gone. */
private fun chipLabel(label: String): String {
    val words = StringBuilder(label.length)
    var index = 0
    while (index < label.length) {
        val c = label[index++]
        when {
            c == '\\' && index < label.length && label[index].code in 0x21..0x7e && !label[index].isLetterOrDigit() -> words.append(label[index++])
            c == '*' || c == '`' -> Unit
            else -> words.append(c)
        }
    }
    return words.replace(SPACES, " ").trim()
}

private val SPACES = Regex("\\s+")

/** [draft] with each of [mentions] as it is shown. */
fun shownDraft(draft: String, mentions: List<DraftMention> = draftMentions(draft)): String {
    if (mentions.isEmpty()) return draft
    return buildString(draft.length) {
        var at = 0
        for (mention in mentions) {
            append(draft, at, mention.start)
            append(mention.shown)
            at = mention.end
        }
        append(draft, at, draft.length)
    }
}
