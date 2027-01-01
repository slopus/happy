package com.slopus.happy.references

import com.slopus.happy.agent.CloudWebLinks
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.agent.HappyUrls

/**
 * Happy reference tags (`<happy-KIND id="…"/>`) an agent writes inline in
 * its Markdown: a tag carries only identity, and the reader shows the live
 * name of what it names. iOS `HappyReferences` (d95fc8b0f), itself a port of
 * `@slopus/happy-agent-client`'s `happyReferences.ts` and the
 * `markdownBlocks.ts` it scans with, over UTF-16 as the reference counts, so
 * all three agree on exactly what is a tag: never inside a code span or
 * fenced code, never after a backslash, and a malformed tag is ordinary text.
 */
object HappyReferences {
    data class Reference(
        val kind: String,
        val id: String,
        /** An artifact's version. */
        val version: Int? = null,
        /** A service's workspace. */
        val workspaceId: String? = null,
    )

    sealed interface Segment {
        data class Text(val text: String) : Segment
        /** [source] is the tag exactly as written. */
        data class Tag(val reference: Reference, val source: String) : Segment
    }

    /** The kinds a reader resolves; any other well-formed kind reads as inert text. */
    val knownKinds: Set<String> = setOf("artifact", "agent", "workspace", "project", "quest", "service", "surface", "vault", "user", "channel", "computer", "repository")

    internal const val MAX_TAG_LENGTH = 512
    internal const val MAX_VALUE_LENGTH = 256

    /** Splits Markdown into text and references. Still [streaming], a trailing tag that has only partly arrived is held back. */
    fun parse(markdown: String, streaming: Boolean = false): List<Segment> {
        val (tags, end) = scan(markdown, streaming)
        val segments = ArrayList<Segment>(tags.size * 2 + 1)
        var position = 0
        for (tag in tags) {
            if (tag.start > position) segments += Segment.Text(markdown.substring(position, tag.start))
            segments += Segment.Tag(tag.reference, markdown.substring(tag.start, tag.end))
            position = tag.end
        }
        if (end > position) segments += Segment.Text(markdown.substring(position, end))
        return segments
    }

    /** Every complete tag outside code replaced by [replace]'s text. */
    fun replace(markdown: String, streaming: Boolean = false, replace: (Reference) -> String): String {
        if ('<' !in markdown) return markdown
        return buildString(markdown.length) {
            for (segment in parse(markdown, streaming)) when (segment) {
                is Segment.Text -> append(segment.text)
                is Segment.Tag -> append(replace(segment.reference))
            }
        }
    }

    /** Streaming text without a trailing tag still arriving, held back rather than flashed as raw text. */
    fun droppingPartialTag(text: String): String {
        if ('<' !in text) return text
        val end = scan(text, streaming = true).second
        return if (end == text.length) text else text.substring(0, end)
    }

    // Reading

    /**
     * What a link's address names, read from the address itself when it is
     * drawn or tapped: a Happy URL (`happy://`, `happy-file:`), a
     * link.happy.page share link as the Happy URL it carries, or a Happy
     * Cloud server's web app link ([CloudWebLinks]) as the one it maps to,
     * locked to that server. Null for a malformed one and any other address.
     */
    fun target(url: String): HappyUrl? = HappyUrls.parse(HappyShareLinks.parse(url)?.url ?: url) ?: CloudWebLinks.parse(url)

    /** The reference [url] names, and the whole parsed URL, which says the server it is locked to, if any: null for a file, a settings page or any other address. */
    fun reference(url: String): Pair<Reference, HappyUrl>? {
        val target = target(url) ?: return null
        val link = target.link as? HappyLink.Reference ?: return null
        return link.tagReference() to target
    }

    /** Whether [url] names a person: a mention, drawn in the strong face and opening nothing. */
    fun mention(url: String): Boolean = reference(url)?.first?.kind == "user"

    /**
     * What a link to [url] shows as in the composer (desktop's
     * composerDraftParse): "#" for a channel, "@" for everything else the
     * grammar names and for a handbook page; null for any other address and
     * for one locked to a server that isn't this one ([here]), which stay as
     * written. Only what the field shows; [mention] stays a person alone.
     */
    fun composerMention(url: String, here: (HappyUrl) -> Boolean): Char? {
        if (HANDBOOK.matches(url)) return '@'
        val target = target(url) ?: return null
        if (target.locked && !here(target)) return null
        val link = target.link
        return if (link is HappyLink.Channel || (link as? HappyLink.Reference)?.kind == HappyReferenceKind.Channel) '#' else '@'
    }

    /** A handbook page's link, as the cluster's handbook tools write it (desktop's handbookLink.ts): this app opens none, so the grammar has no kind for it. */
    private val HANDBOOK = Regex("happy://handbook/[A-Za-z0-9_-]{1,128}")

    /** The channel [url] names (`happy://channels/<id>`, or a share or web app link to one), by ID; null for anything else. */
    fun channel(url: String): String? = reference(url)?.first?.takeIf { it.kind == "channel" }?.id

    /** Whether [url] mentions [userId]. */
    fun mentions(url: String, userId: String): Boolean = reference(url)?.first?.let { it.kind == "user" && it.id == userId } == true

    /** The people [text] mentions by their links (`[Ann Lee](happy://users/ann)`), each once, the first [MOST_MENTIONS] (happy-cluster's §3.1). */
    fun mentioned(text: String): List<String> {
        if (!text.contains("happy:", ignoreCase = true)) return emptyList()
        return HappyMarkdownLinks.matches(text).mapNotNull { match -> match.url.takeUnless { match.image }?.let(::reference)?.first?.takeIf { it.kind == "user" }?.id }
            .distinct().take(MOST_MENTIONS)
    }

    const val MOST_MENTIONS = 20

    /**
     * Whether a Markdown link to [url] is the app's own to open: a Happy URL
     * (`happy://`, `happy-file:`), well-formed or not, a link.happy.page
     * share link carrying one, or a Happy Cloud server's web app link to
     * one ([CloudWebLinks]). A mention opens nothing.
     */
    fun opensInApp(url: String): Boolean = (HappyUrls.owns(url) || HappyShareLinks.parse(url) != null || CloudWebLinks.parse(url) != null) && !mention(url)

    /**
     * The Markdown a message is drawn from (desktop's `messageReferencesResolve`,
     * iOS `HappyReferences.markdown`). A Happy link, a share link or a
     * `happy://` one written as Markdown (`[](https://link.happy.page/…)`),
     * reads as the current name of what it names, whatever its label says
     * (a label goes stale on a rename), and keeps the address it was written
     * with: what it opens and whether it shimmers is read from that address
     * where it is drawn ([target], [References.resolve]). A person reads as "@"
     * and their name. What isn't found, archived, malformed or another
     * server's ([here] says whether a locked link's server is this connection) reads as
     * its placeholder ("an unavailable agent"), never the label: a share link
     * stays a link, so a tap says its server isn't connected, and a `happy://`
     * one is words. As on desktop, a deleted artifact is its last title as
     * words, a file link its path and a settings link "Settings"; a button
     * keeps its words. A bare link is its address. A tag (`<happy-agent id/>`)
     * reads as a link to the Happy URL it names, or as its words where it opens
     * nothing; a kind this build doesn't know is never asked about. Still
     * [streaming], a tag only partly come is held back.
     *
     * With [labels] (an artifact's document, where Kirill allows naming a
     * link), a Happy link with words of its own stays exactly as written,
     * opening and shimmering as any other; `[](…)` still reads as the name.
     */
    fun markdown(text: String, references: References, streaming: Boolean = false, here: ((HappyUrl) -> Boolean)? = null, labels: Boolean = false): String {
        val linked = HappyMarkdownLinks.replace(text) { match ->
            if (match.image || (labels && label(match.label).isNotEmpty())) return@replace null
            val title = if (match.button) " \"button\"" else ""
            fun link(name: String) = "[$name](${match.url}$title)"
            // What a reference link opens here, under its live name, is a mention chip (Steve), as a person's is.
            fun chip(name: String) = if (labels || match.button || !HappyMarkdownLinks.isHappyUrl(match.url)) link(name) else "[$name](${match.url} \"$MENTION_TITLE\")"
            // What opens nothing: a share or web app link still says so when tapped, a Happy URL is its words.
            fun unresolved(words: String) = if (match.button || !HappyMarkdownLinks.isHappyUrl(match.url)) link(words) else words
            val url = match.link ?: return@replace if (match.button) null else unresolved(label(references.words.unavailableReference))
            when (val target = url.link) {
                is HappyLink.Settings -> if (match.button) null else link(SETTINGS)
                is HappyLink.File -> if (match.button) null else link(label(target.path))
                is HappyLink.SurfaceFile -> if (match.button) null else link(label(target.path.substringAfterLast('/')))
                is HappyLink.VaultFile -> if (match.button) null else link(label(target.path.substringAfterLast('/')))
                // No URL names a channel; parsing never makes one. A folder's link keeps its words.
                is HappyLink.Channel, is HappyLink.Message, is HappyLink.Folder -> null
                // A Space the reader joined reads as its title now, a chip; any other keeps its words.
                is HappyLink.Space -> references.spaces[target.id]?.let(::label)?.takeIf { it.isNotEmpty() && !(url.locked && here?.invoke(url) != true) }?.let(::chip)
                is HappyLink.Reference -> {
                    val reference = target.tagReference()
                    val placeholder = label(references.placeholder(reference))
                    val shown = references.view(reference)
                    // A channel the reader can't see is "#" and the words it was written with, opening nothing.
                    if (reference.kind == "channel" && (shown !is References.View.Link || url.locked && here?.invoke(url) != true)) {
                        return@replace label(match.label).removePrefix("#").takeIf { it.isNotEmpty() }?.let { "#$it" } ?: unresolved(placeholder)
                    }
                    if (url.locked && here?.invoke(url) != true) return@replace unresolved(placeholder)
                    val name = label(shown.label).ifEmpty { placeholder }
                    when {
                        // An agent the reader may not see stays the link that says so.
                        shown is References.View.Link && (shown.noAccess || shown.reading) -> link(name)
                        shown !is References.View.Text -> chip(name)
                        name == placeholder -> unresolved(name)
                        // Named, not offered: a deleted artifact's last title, a hidden subagent's.
                        else -> if (match.button) link(name) else name
                    }
                }
            }
        }
        return replace(linked, streaming) { reference ->
            val shown = if (reference.kind in knownKinds) references.view(reference) else References.View.Text(references.placeholder(reference))
            val name = label(shown.label).ifEmpty { label(references.placeholder(reference)) }
            when (shown) {
                is References.View.Link, is References.View.Mention -> url(reference)?.let { "[$name]($it)" } ?: name
                is References.View.Text -> name
            }
        }
    }

    /**
     * The same words as plain text, for what is read aloud and copied
     * (`messageReferencesPlainText`): tags as their names, and everything
     * else, links among it, exactly as written.
     */
    fun plain(text: String, references: References, streaming: Boolean = false): String =
        replace(text, streaming) { reference ->
            if (reference.kind in knownKinds) references.view(reference).label else references.placeholder(reference)
        }

    /**
     * [text] with the Happy links naming this connection ([here]) as the
     * tags they read as, share links among them, so what they name is read
     * ([ReferenceReader.read]).
     */
    fun linkTags(text: String, here: ((HappyUrl) -> Boolean)?): String =
        HappyMarkdownLinks.replace(text) { match ->
            val url = match.link ?: return@replace null
            if (url.locked && here?.invoke(url) != true) return@replace null
            (url.link as? HappyLink.Reference)?.tagReference()?.let(::tagSource)
        }

    /**
     * The artifact a person's message closes with as a card (desktop's
     * `messageArtifactReference`): the first one it names on this connection
     * ([here] says whether a locked link's server is it), as a tag, a Happy
     * link written as Markdown (not a picture) or a bare share or web app
     * link. Nothing in code counts.
     */
    fun firstArtifact(text: String, here: ((HappyUrl) -> Boolean)?): Reference? {
        if (!References.mayHold(text)) return null
        var found: Pair<Int, Reference>? = null
        fun take(at: Int, reference: Reference) {
            if (reference.kind == "artifact" && (found?.first ?: Int.MAX_VALUE) > at) found = at to reference
        }
        fun take(at: Int, url: HappyUrl?) {
            if (url == null || url.locked && here?.invoke(url) != true) return
            (url.link as? HappyLink.Reference)?.let { take(at, it.tagReference()) }
        }
        val links = HappyMarkdownLinks.matches(text)
        for (match in links) if (!match.image) take(match.start, match.link)
        scan(text, streaming = false).first.forEach { take(it.start, it.reference) }
        // A bare address, outside code and outside the Markdown links already read.
        for ((start, end) in textBlocks(text)) {
            var index = start
            while (index < end) {
                when (text[index]) {
                    '\\' -> index += 2
                    '`' -> index = skipCodeSpan(text, index, end, open = false)
                    'h' -> {
                        val bare = BARE_LINK.matchAt(text, index)?.takeIf { match -> links.none { index >= it.start && index < it.end } }
                        if (bare != null) {
                            take(index, target(bare.value.trimEnd('.', ',', ')', ';', ':', '!', '?')))
                            index = bare.range.last + 1
                        } else {
                            index++
                        }
                    }
                    else -> index++
                }
            }
        }
        return found?.second
    }

/**
     * The first Happy link [text] shares, as written, for its preview card: a Markdown link (not a
     * picture) or a bare share or web app link, to anything the grammar names, outside code. A
     * mention (`happy://users/…` written as a link) is no share and has none; nor has a tag.
     */
    fun firstLink(text: String): String? {
        if (!References.mayHold(text)) return null
        var found: Pair<Int, String>? = null
        fun take(at: Int, url: String) {
            val target = target(url) ?: return
            if (target.link is HappyLink.Channel) return
            if (url.startsWith("happy:", ignoreCase = true) && (target.link as? HappyLink.Reference)?.kind == HappyReferenceKind.User) return
            if ((found?.first ?: Int.MAX_VALUE) > at) found = at to url
        }
        val links = HappyMarkdownLinks.matches(text)
        for (match in links) if (!match.image && !match.button && match.link != null) take(match.start, match.url)
        for ((start, end) in textBlocks(text)) {
            var index = start
            while (index < end) {
                when (text[index]) {
                    '\\' -> index += 2
                    '`' -> index = skipCodeSpan(text, index, end, open = false)
                    'h' -> {
                        val bare = BARE_LINK.matchAt(text, index)?.takeIf { match -> links.none { index >= it.start && index < it.end } }
                        if (bare != null) {
                            take(index, bare.value.trimEnd('.', ',', ')', ';', ':', '!', '?'))
                            index = bare.range.last + 1
                        } else {
                            index++
                        }
                    }
                    else -> index++
                }
            }
        }
        return found?.second
    }

    private val BARE_LINK = Regex("https://[^\\s<>()\\[\\]`\"]+")

    /**
     * The title [markdown] gives a Happy reference link it resolved, which the
     * message's Markdown reads as a mention chip ([com.slopus.happy.chat.markdown.SpanStyle.Mention]).
     */
    const val MENTION_TITLE = "mention"

    /** What a settings link with no words reads as (desktop's). */
    private const val SETTINGS = "Settings"

    /** [reference] as the tag that names it. */
    private fun tagSource(reference: Reference): String =
        "<happy-${reference.kind} id=\"${reference.id}\"" +
            (reference.version?.let { " version=\"$it\"" } ?: "") +
            (reference.workspaceId?.let { " workspace=\"$it\"" } ?: "") + "/>"

    /** The Happy URL a tag's [reference] names, on the conversation's own installation; null where the grammar has none. */
    private fun url(reference: Reference): String? {
        val kind = HappyReferenceKind.entries.firstOrNull { it.tag == reference.kind } ?: return null
        return runCatching {
            HappyUrls.format(
                HappyLink.Reference(
                    kind,
                    reference.id,
                    version = reference.version.takeIf { kind == HappyReferenceKind.Artifact },
                    workspaceId = reference.workspaceId.takeIf { kind == HappyReferenceKind.Service },
                ),
            )
        }.getOrNull()
    }

    /** A Happy URL's entity as the reference a tag would name. */
    private fun HappyLink.Reference.tagReference(): Reference {
        return Reference(kind.tag, id, version, workspaceId)
    }

    /** What a tag calls this kind: `<happy-TAG id="…"/>`. */
    private val HappyReferenceKind.tag: String
        get() = when (this) {
            HappyReferenceKind.Artifact -> "artifact"
            HappyReferenceKind.Agent -> "agent"
            HappyReferenceKind.Workspace -> "workspace"
            HappyReferenceKind.Project -> "project"
            HappyReferenceKind.Quest -> "quest"
            HappyReferenceKind.Service -> "service"
            HappyReferenceKind.Surface -> "surface"
            HappyReferenceKind.Vault -> "vault"
            HappyReferenceKind.User -> "user"
            HappyReferenceKind.Channel -> "channel"
            HappyReferenceKind.Computer -> "computer"
            HappyReferenceKind.Repository -> "repository"
        }

    private val lineBreaks = Regex("\\s*[\\r\\n]+\\s*")

    /** A name as running words on one line. The chat's Markdown has no escapes, so what would open a span or end the link goes instead. */
    internal fun label(text: String): String = buildString {
        for (character in text.replace(lineBreaks, " ")) when (character) {
            '[' -> append('(')
            ']' -> append(')')
            '*', '`' -> Unit
            else -> append(character)
        }
    }.trim { it == '\t' || Character.getType(it) == Character.SPACE_SEPARATOR.toInt() }

    // Scan

    private class Tag(val start: Int, val end: Int, val reference: Reference)

    private const val OPEN = "<happy-"

    private fun isLower(c: Char) = c in 'a'..'z'
    private fun isUpper(c: Char) = c in 'A'..'Z'
    private fun isDigit(c: Char) = c in '0'..'9'
    private fun isBlank(c: Char) = c == ' ' || c == '\t'

    /** The complete tags outside code, and where the text ends once a streaming partial is dropped. */
    private fun scan(text: String, streaming: Boolean): Pair<List<Tag>, Int> {
        val tags = ArrayList<Tag>()
        for ((start, end) in textBlocks(text)) {
            val last = end == text.length
            var index = start
            while (index < end) {
                when (text[index]) {
                    '\\' -> index += 2
                    '`' -> index = skipCodeSpan(text, index, end, open = streaming && last)
                    '<' -> {
                        val tag = matchTag(text, index)
                        when {
                            tag != null -> {
                                tags += tag
                                index = tag.end
                            }
                            streaming && last && isTagPrefix(text, index) -> return tags to index
                            else -> index++
                        }
                    }
                    else -> index++
                }
            }
        }
        return tags to text.length
    }

    /** `^[ \t]*(?:>[ \t]?)*[ \t]*`: where the quote markers of the line [from] until [to] end. */
    private fun afterQuotes(text: String, from: Int, to: Int): Int {
        var index = from
        while (index < to && isBlank(text[index])) index++
        while (index < to && text[index] == '>') {
            index++
            if (index < to && isBlank(text[index])) index++
        }
        while (index < to && isBlank(text[index])) index++
        return index
    }

    private fun run(text: String, from: Int, to: Int, character: Char): Int {
        var index = from
        while (index < to && text[index] == character) index++
        return index - from
    }

    private fun blankFrom(text: String, from: Int, to: Int): Boolean {
        for (i in from until to) if (!isBlank(text[i]) && text[i] != '\r') return false
        return true
    }

    /**
     * `textBlocks`: the runs that are neither fenced code nor blank lines,
     * each with its line endings, as (start, end). A fence never closed runs to the end.
     */
    internal fun textBlocks(text: String): List<Pair<Int, Int>> {
        val blocks = ArrayList<Pair<Int, Int>>()
        var blockStart = -1
        var fenceMarker = ' '
        var fenceLength = 0
        var lineStart = 0
        while (lineStart < text.length) {
            val newline = text.indexOf('\n', lineStart)
            val lineStop = if (newline < 0) text.length else newline
            val lineEnd = if (newline < 0) text.length else newline + 1
            val at = afterQuotes(text, lineStart, lineStop)
            if (fenceLength > 0) {
                // `^…(`+|~+)[ \t\r]*$`
                if (at < lineStop && text[at] == fenceMarker) {
                    val length = run(text, at, lineStop, fenceMarker)
                    if (length >= fenceLength && blankFrom(text, at + length, lineStop)) fenceLength = 0
                }
            } else {
                var opened = false
                if (at < lineStop && (text[at] == '`' || text[at] == '~')) {
                    val marker = text[at]
                    val length = run(text, at, lineStop, marker)
                    var terminated = false
                    var backtick = false
                    for (i in at + length until lineStop) {
                        val c = text[i]
                        // `(.*)$` crosses no line terminator; a backtick fence's info has no backtick.
                        if (c == '\r' || c == '\u2028' || c == '\u2029') terminated = true
                        if (c == '`') backtick = true
                    }
                    if (length >= 3 && !terminated && !(marker == '`' && backtick)) {
                        if (blockStart >= 0) blocks += blockStart to lineStart
                        blockStart = -1
                        fenceMarker = marker
                        fenceLength = length
                        opened = true
                    }
                }
                if (!opened) {
                    if (blankFrom(text, lineStart, lineStop)) {
                        if (blockStart >= 0) blocks += blockStart to lineStart
                        blockStart = -1
                    } else if (blockStart < 0) {
                        blockStart = lineStart
                    }
                }
            }
            lineStart = lineEnd
        }
        if (blockStart >= 0) blocks += blockStart to text.length
        return blocks
    }

    /**
     * `skipCodeSpan`: past a code span opening at [start]. Backticks with no
     * closing run of the same length are literal, except at the end of
     * streaming text ([open]), where everything after the opening run is code.
     */
    internal fun skipCodeSpan(text: String, start: Int, end: Int, open: Boolean): Int {
        val length = run(text, start, text.length, '`')
        var index = start + length
        while (index < end) {
            val next = text.indexOf('`', index).takeIf { it in 0 until end } ?: break
            val closing = run(text, next, text.length, '`')
            if (closing == length) return next + closing
            index = next + closing
        }
        return if (open) end else start + length
    }

    /** The tag starting at [start]: `<happy-KIND (name="value")+ />`. */
    private fun matchTag(text: String, start: Int): Tag? {
        val count = text.length
        if (!text.startsWith(OPEN, start)) return null
        var index = start + OPEN.length
        // KIND: [a-z][a-z0-9]*(?:-[a-z0-9]+)*
        val kindStart = index
        if (index >= count || !isLower(text[index])) return null
        index++
        while (index < count) {
            if (isLower(text[index]) || isDigit(text[index])) {
                index++
            } else if (text[index] == '-' && index + 1 < count && (isLower(text[index + 1]) || isDigit(text[index + 1]))) {
                index += 2
            } else {
                break
            }
        }
        val kind = text.substring(kindStart, index)
        val attributes = HashMap<String, String>()
        var duplicate = false
        var seen = 0
        while (true) {
            val blanks = index
            while (index < count && isBlank(text[index])) index++
            if (index >= count) return null
            if (text[index] == '/') {
                if (seen == 0 || index + 1 >= count || text[index + 1] != '>') return null
                index += 2
                break
            }
            // Another attribute, after at least one blank.
            if (index == blanks || !isLower(text[index])) return null
            val nameStart = index
            index++
            while (index < count && (isLower(text[index]) || isDigit(text[index]) || text[index] == '-')) index++
            val name = text.substring(nameStart, index)
            if (index + 1 >= count || text[index] != '=' || text[index + 1] != '"') return null
            index += 2
            val valueStart = index
            while (index < count && text[index] != '"' && text[index] != '<' && text[index] != '>' && text[index] != '\r' && text[index] != '\n') index++
            if (index >= count || text[index] != '"' || index - valueStart > MAX_VALUE_LENGTH) return null
            val value = text.substring(valueStart, index)
            index++
            if (attributes.put(name, value) != null) duplicate = true
            seen++
        }
        if (index - start > MAX_TAG_LENGTH || duplicate) return null
        val id = attributes["id"]?.takeIf(::isId) ?: return null
        val version = attributes["version"]?.let { if (isVersion(it)) it.toInt() else return null }
        val workspaceId = attributes["workspace"]?.let { if (isId(it)) it else return null }
        return Tag(start, index, Reference(kind, id, version, workspaceId))
    }

    /** `[A-Za-z0-9_-]{1,128}` */
    private fun isId(value: String): Boolean =
        value.length in 1..128 && value.all { isLower(it) || isUpper(it) || isDigit(it) || it == '_' || it == '-' }

    /** `[1-9][0-9]{0,8}` */
    private fun isVersion(value: String): Boolean =
        value.length in 1..9 && value[0] != '0' && value.all(::isDigit)

    private enum class State { KindStart, Kind, KindDash, Space, Name, Equals, Value, AfterValue, Slash }

    /** Whether the text from [start], which is a `<`, could still grow into a complete tag. It walks code points, as the reference does. */
    private fun isTagPrefix(text: String, start: Int): Boolean {
        val length = text.length - start
        if (length >= MAX_TAG_LENGTH) return false
        if (length <= OPEN.length) return OPEN.startsWith(text.substring(start))
        if (!text.startsWith(OPEN, start)) return false
        var state = State.KindStart
        var attributeSeen = false
        var valueLength = 0
        var index = start + OPEN.length
        while (index < text.length) {
            val scalar = text.codePointAt(index)
            index += Character.charCount(scalar)
            val lower = scalar in 0x61..0x7A
            val digit = scalar in 0x30..0x39
            val blank = scalar == ' '.code || scalar == '\t'.code
            when (state) {
                State.KindStart, State.KindDash -> {
                    if (!(lower || (digit && state == State.KindDash))) return false
                    state = State.Kind
                }
                State.Kind -> when {
                    scalar == '-'.code -> state = State.KindDash
                    blank -> state = State.Space
                    !lower && !digit -> return false
                }
                State.Space -> when {
                    lower -> state = State.Name
                    scalar == '/'.code && attributeSeen -> state = State.Slash
                    !blank -> return false
                }
                State.Name -> when {
                    scalar == '='.code -> state = State.Equals
                    !lower && !digit && scalar != '-'.code -> return false
                }
                State.Equals -> {
                    if (scalar != '"'.code) return false
                    state = State.Value
                    valueLength = 0
                }
                State.Value -> when (scalar) {
                    '"'.code -> {
                        attributeSeen = true
                        state = State.AfterValue
                    }
                    '<'.code, '>'.code, '\r'.code, '\n'.code -> return false
                    else -> if (++valueLength > MAX_VALUE_LENGTH) return false
                }
                // A closed value is followed by a blank or `/>`, never directly by a name.
                State.AfterValue -> when {
                    blank -> state = State.Space
                    scalar == '/'.code -> state = State.Slash
                    else -> return false
                }
                State.Slash -> return false
            }
        }
        return true
    }
}
