package com.slopus.happy.chat.markdown

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyUrls

// happy-app's components/markdown parser (parseMarkdown.ts,
// parseMarkdownBlock.ts, parseMarkdownSpans.ts): a line-oriented subset of
// markdown, the one the chat renders. Pure Kotlin; rows parse off the main
// thread and hand the blocks to Compose.

/** [InkMention]: a [Mention] in the reader's own filled bubble, tinted with the bubble's ink rather than the mention's colour. */
enum class SpanStyle { Italic, Bold, Semibold, Code, Mention, OwnMention, Strikethrough, InkMention, ContextFile }

/** [button]: a link whose title is exactly `button` (API.md, "Buttons"); only a Happy link is ever shown as one. */
@Immutable
data class MarkdownSpan(
    val styles: Set<SpanStyle>,
    val text: String,
    val url: String? = null,
    val button: Boolean = false,
    val math: MessageMath? = null,
)

@Immutable
sealed interface MarkdownBlock {
    data class Text(val content: List<MarkdownSpan>) : MarkdownBlock
    data class Header(val level: Int, val content: List<MarkdownSpan>) : MarkdownBlock
    data class ListItem(val depth: Int, val spans: List<MarkdownSpan>)
    data class BulletList(val items: List<ListItem>) : MarkdownBlock
    data class NumberedItem(val number: Int, val depth: Int, val spans: List<MarkdownSpan>)
    data class NumberedList(val items: List<NumberedItem>) : MarkdownBlock
    data class CodeBlock(val language: String?, val content: String) : MarkdownBlock
    data class Mermaid(val content: String) : MarkdownBlock
    data object HorizontalRule : MarkdownBlock
    /** `<options>` the agent offers; tapping one sends it as the next message. */
    data class Options(val items: List<String>) : MarkdownBlock
    data class Table(val headers: List<List<MarkdownSpan>>, val rows: List<List<List<MarkdownSpan>>>) : MarkdownBlock
    data class Image(val alt: String, val url: String) : MarkdownBlock
    /** The well-formed Happy links titled `button` in the block before, lifted out of it, in order: one button each. */
    data class Buttons(val links: List<MarkdownSpan>) : MarkdownBlock
    /** A message's `>` lines: [blocks] what they quote, [text] their Markdown with one level of markers taken off (a nested quote keeps its own), which its copy button copies. */
    data class Quote(val blocks: List<MarkdownBlock>, val text: String) : MarkdownBlock
}

private val SPAN_PATTERN = Regex("""(\*\*(.*?)(?:\*\*|$))|(\*(.*?)(?:\*|$))|(\[([^\]]*)\](?:\(((?:[^()]|\([^()]*\))+)\))?)|(`(.*?)(?:`|$))|(~~(?=\S)(.*?\S)~~)""")
private val URL_PATTERN = Regex("""(?:https?://|happy://spaces/)[^\s<]+""")
private val TRAILING_PUNCTUATION = Regex("""[),.;:!?]$""")
private val TABLE_SEPARATOR = Regex("""^[|\s\-:=]*$""")
private val OPTION = Regex("""<option>(.*?)</option>""")
private val IMAGE = Regex("""^!\[([^\]]*)\]\(([^)]+)\)$""")
private val NUMBERED = Regex("""^(\d+)\.\s+""")
private val BULLET = Regex("""^([-*+])\s+""")
private val HTTP_URL = Regex("^https?://", RegexOption.IGNORE_CASE)
/** A link's destination, bare or in `<>`, then an optional title in `"`, `'` or parentheses. */
private val LINK_TARGET = Regex("""(?:<([^<>\n]*)>|(\S+))(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?""")
/** A settings link's host, internal or in an instance link, well-formed or not. */
private val SETTINGS_HOST = Regex("^happy://(?:[a-z][a-z0-9]{23}/)?settings(?:[/?#]|$)")

fun isHttpMarkdownLink(url: String): Boolean = HTTP_URL.containsMatchIn(url.trim())

fun parseMarkdown(markdown: String): List<MarkdownBlock> = parseMarkdownBlocks(markdown)

/** The first line of [markdown] with words, as it reads without its marks: what a quote of it says in one line. Null for none. */
fun markdownFirstLine(markdown: String, limit: Int = 160): String? {
    fun line(text: String) = text.lineSequence().map(String::trim).firstOrNull { it.isNotEmpty() }
    fun line(spans: List<MarkdownSpan>) = line(spans.joinToString("") { it.text })
    fun line(blocks: List<MarkdownBlock>): String? = blocks.firstNotNullOfOrNull { block ->
        when (block) {
            is MarkdownBlock.Text -> line(block.content)
            is MarkdownBlock.Header -> line(block.content)
            is MarkdownBlock.BulletList -> block.items.firstNotNullOfOrNull { line(it.spans) }
            is MarkdownBlock.NumberedList -> block.items.firstNotNullOfOrNull { line(it.spans) }
            is MarkdownBlock.CodeBlock -> line(block.content)
            is MarkdownBlock.Mermaid -> line(block.content)
            is MarkdownBlock.Options -> block.items.firstNotNullOfOrNull(::line)
            is MarkdownBlock.Table -> block.headers.mapNotNull { line(it) }.joinToString(" ").ifEmpty { null }
            is MarkdownBlock.Image -> line(block.alt)
            is MarkdownBlock.Buttons -> line(block.links)
            is MarkdownBlock.Quote -> line(block.blocks)
            MarkdownBlock.HorizontalRule -> null
        }
    }
    // A quote needs the start alone, and a message may hold 100,000 characters.
    val start = markdown.trimStart().take(limit * 12)
    return (line(parseMarkdown(start)) ?: line(start))?.take(limit)
}

/** Chat Markdown, with math as opaque spans. Documents, editors and diffs keep their existing parser. */
fun parseMessageMarkdown(markdown: String, hasPage: ((String) -> Boolean)? = null): List<MarkdownBlock> {
    val mask = MessageMathMask.read(markdown)
    val blocks = parseBlocks(mask?.markdown ?: markdown, frontmatter = false, message = true, mask = mask)
    return if (hasPage == null) blocks else settleSettingsLinks(blocks, hasPage)
}

/**
 * [markdown] parsed as a whole document (a file, an artifact): its opening
 * YAML frontmatter is a `yaml` code block ([MarkdownFrontmatter]). A
 * conversation's messages are not read this way: one that opens with a rule
 * is not a document, and would change shape as it streams once a second
 * rule arrived.
 */
fun parseMarkdownDocument(markdown: String): List<MarkdownBlock> = parseMarkdownBlocks(markdown, frontmatter = true)

/**
 * YAML frontmatter: a document whose very first line is exactly `---`,
 * closed by a later line that is exactly `---` or `...`. Read by CommonMark
 * it is a rule and a setext heading holding every line of the YAML; the
 * renderers show it as a `yaml` code block instead. Only the start of a
 * document opens one, and one that never closes is not one. iOS's
 * `MarkdownFrontmatter` is the same rules.
 */
object MarkdownFrontmatter {
    /** The index of the line closing the frontmatter [lines] (a document split on '\n') open with, null when they open with none. */
    fun closingLine(lines: List<String>): Int? {
        if (lines.isEmpty() || bare(lines[0].removePrefix("\uFEFF")) != "---") return null
        for (index in 1 until lines.size) {
            val line = bare(lines[index])
            if (line == "---" || line == "...") return index
        }
        return null
    }

    /** The YAML between the opening line and the one at [close]. */
    fun content(lines: List<String>, close: Int): String = lines.subList(1, close).joinToString("\n", transform = ::bare)

    /**
     * The document's frontmatter, fences included and as written, and what
     * follows it; null when it has none. For the passes that rewrite a
     * document's Markdown before it is parsed, which leave YAML alone.
     */
    fun split(markdown: String): Pair<String, String>? {
        val lines = markdown.split('\n')
        val close = closingLine(lines) ?: return null
        return lines.subList(0, close + 1).joinToString("\n") to lines.subList(close + 1, lines.size).joinToString("\n")
    }

    /** A line without the '\r' a CRLF file leaves at its end. */
    private fun bare(line: String): String = line.removeSuffix("\r")
}

/**
 * [markdown] parsed for one connection: a settings link to a page [hasPage]
 * says it hasn't is its label as inert text, inline or asking to be a
 * button (API.md, "Settings links"). Null [hasPage] leaves every link.
 */
fun parseMarkdown(markdown: String, hasPage: ((String) -> Boolean)?): List<MarkdownBlock> =
    parseMarkdownBlocks(markdown).let { blocks -> if (hasPage == null) blocks else settleSettingsLinks(blocks, hasPage) }

/** [blocks] with every settings link to a page [hasPage] hasn't made its words; a block with none is the same object. */
fun settleSettingsLinks(blocks: List<MarkdownBlock>, hasPage: (String) -> Boolean): List<MarkdownBlock> {
    fun inert(span: MarkdownSpan): Boolean {
        val url = span.url ?: return false
        if (!SETTINGS_HOST.containsMatchIn(url)) return false
        val parsed = HappyUrls.parse(url) ?: return false
        // An instance link's page is that installation's to have; it opens there.
        return parsed.instanceId == null && (parsed.link as? HappyLink.Settings)?.page?.let(hasPage) == false
    }
    fun settle(spans: List<MarkdownSpan>): List<MarkdownSpan> =
        if (spans.none(::inert)) spans else spans.map { if (inert(it)) it.copy(url = null, button = false) else it }
    var changed = false
    val out = ArrayList<MarkdownBlock>(blocks.size)
    for (block in blocks) {
        val settled: MarkdownBlock = when (block) {
            is MarkdownBlock.Text -> settle(block.content).let { if (it === block.content) block else MarkdownBlock.Text(it) }
            is MarkdownBlock.Header -> settle(block.content).let { if (it === block.content) block else MarkdownBlock.Header(block.level, it) }
            is MarkdownBlock.BulletList ->
                if (block.items.none { item -> item.spans.any(::inert) }) block else MarkdownBlock.BulletList(block.items.map { it.copy(spans = settle(it.spans)) })
            is MarkdownBlock.NumberedList ->
                if (block.items.none { item -> item.spans.any(::inert) }) block else MarkdownBlock.NumberedList(block.items.map { it.copy(spans = settle(it.spans)) })
            is MarkdownBlock.Quote -> settleSettingsLinks(block.blocks, hasPage).let { if (it === block.blocks) block else MarkdownBlock.Quote(it, block.text) }
            is MarkdownBlock.Table ->
                if ((block.headers + block.rows.flatten()).none { cell -> cell.any(::inert) }) block
                else MarkdownBlock.Table(block.headers.map(::settle), block.rows.map { row -> row.map(::settle) })
            // A button that opens nothing is its words, in its place among the others.
            is MarkdownBlock.Buttons -> {
                if (block.links.none(::inert)) block
                else {
                    changed = true
                    val live = ArrayList<MarkdownSpan>()
                    for (link in block.links) {
                        if (!inert(link)) { live += link; continue }
                        if (live.isNotEmpty()) out += MarkdownBlock.Buttons(live.toList()).also { live.clear() }
                        out += MarkdownBlock.Text(listOf(MarkdownSpan(link.styles, link.text)))
                    }
                    if (live.isEmpty()) continue
                    MarkdownBlock.Buttons(live)
                }
            }
            else -> block
        }
        if (settled !== block) changed = true
        out += settled
    }
    return if (changed) out else blocks
}

/** [blocks] with each link [isMention] says names the reader marked [SpanStyle.OwnMention]: the reader's own, tinted. */
fun markOwnMentions(blocks: List<MarkdownBlock>, isMention: (url: String) -> Boolean): List<MarkdownBlock> =
    markSpans(blocks, SpanStyle.OwnMention) { span -> span.url?.let(isMention) == true }

/** Only a Cloud conversation can open an absolute task path. Other Markdown keeps it as plain text. */
internal fun markContextFiles(blocks: List<MarkdownBlock>): List<MarkdownBlock> =
    markSpans(blocks, SpanStyle.ContextFile) { span -> span.url?.let(com.slopus.happy.agent.ContextFiles::link) != null }

/** [blocks] of the reader's own filled bubble, each mention chip in them marked [SpanStyle.InkMention], so it reads on the fill. */
fun inkMentions(blocks: List<MarkdownBlock>): List<MarkdownBlock> =
    markSpans(blocks, SpanStyle.InkMention) { span -> SpanStyle.Mention in span.styles }

private fun markSpans(blocks: List<MarkdownBlock>, style: SpanStyle, wanted: (MarkdownSpan) -> Boolean): List<MarkdownBlock> {
    fun own(span: MarkdownSpan) = style !in span.styles && wanted(span)
    fun mark(spans: List<MarkdownSpan>): List<MarkdownSpan> =
        if (spans.none(::own)) spans else spans.map { if (own(it)) it.copy(styles = it.styles + style) else it }
    var changed = false
    val out = blocks.map { block ->
        val marked = when (block) {
            is MarkdownBlock.Text -> mark(block.content).let { if (it === block.content) block else MarkdownBlock.Text(it) }
            is MarkdownBlock.Header -> mark(block.content).let { if (it === block.content) block else MarkdownBlock.Header(block.level, it) }
            is MarkdownBlock.BulletList -> if (block.items.none { it.spans.any(::own) }) block else MarkdownBlock.BulletList(block.items.map { it.copy(spans = mark(it.spans)) })
            is MarkdownBlock.NumberedList -> if (block.items.none { it.spans.any(::own) }) block else MarkdownBlock.NumberedList(block.items.map { it.copy(spans = mark(it.spans)) })
            is MarkdownBlock.Quote -> markSpans(block.blocks, style, wanted).let { if (it === block.blocks) block else MarkdownBlock.Quote(it, block.text) }
            is MarkdownBlock.Table ->
                if ((block.headers + block.rows.flatten()).none { cell -> cell.any(::own) }) block
                else MarkdownBlock.Table(block.headers.map(::mark), block.rows.map { row -> row.map(::mark) })
            else -> block
        }
        if (marked !== block) changed = true
        marked
    }
    return if (changed) out else blocks
}

private fun MutableList<MarkdownSpan>.pushTextWithAutoLinks(text: String, styles: Set<SpanStyle>) {
    var lastIndex = 0
    for (match in URL_PATTERN.findAll(text)) {
        val plain = text.substring(lastIndex, match.range.first)
        if (plain.isNotEmpty()) add(MarkdownSpan(styles, plain))
        var url = match.value
        var trailing = ""
        while (TRAILING_PUNCTUATION.containsMatchIn(url)) {
            trailing = url.last() + trailing
            url = url.dropLast(1)
        }
        if (url.isNotEmpty()) add(MarkdownSpan(styles, url, url.takeUnless { it.startsWith("happy:") && HappyUrls.parse(it) == null }))
        if (trailing.isNotEmpty()) add(MarkdownSpan(styles, trailing))
        lastIndex = match.range.last + 1
    }
    if (lastIndex < text.length) add(MarkdownSpan(styles, text.substring(lastIndex)))
}

fun parseMarkdownSpans(markdown: String, header: Boolean): List<MarkdownSpan> = ArrayList<MarkdownSpan>().also { it.addSpans(markdown, header, emptySet()) }

/**
 * [markdown]'s spans, each with [styles] over its own. Bold and italic are
 * read again inside, so a link or code in them is one, in their style
 * (`**[X](url)**` is one bold link).
 */
private fun MutableList<MarkdownSpan>.addSpans(markdown: String, header: Boolean, styles: Set<SpanStyle>) {
    var lastIndex = 0
    for (match in SPAN_PATTERN.findAll(markdown)) {
        // JS's global exec never yields an empty match here, but Kotlin's
        // findAll steps past one; an empty match carries nothing either way.
        if (match.value.isEmpty()) continue
        val plain = markdown.substring(lastIndex, match.range.first)
        if (plain.isNotEmpty()) pushTextWithAutoLinks(plain, styles)
        val g = match.groups
        when {
            g[1] != null -> addSpans(g[2]?.value.orEmpty(), header, if (header) styles else styles + SpanStyle.Bold)
            g[3] != null -> addSpans(g[4]?.value.orEmpty(), header, if (header) styles else styles + SpanStyle.Italic)
            g[5] != null -> {
                val target = g[7]?.value
                if (target != null) add(link(g[6]!!.value, target, styles))
                else pushTextWithAutoLinks("[${g[6]!!.value}]", styles)
            }
            g[8] != null -> add(MarkdownSpan(styles + SpanStyle.Code, g[9]?.value.orEmpty()))
            g[10] != null -> addSpans(g[11]?.value.orEmpty(), header, styles + SpanStyle.Strikethrough)
        }
        lastIndex = match.range.last + 1
    }
    if (lastIndex < markdown.length) pushTextWithAutoLinks(markdown.substring(lastIndex), styles)
}

/**
 * `[text](target)` as a span in [styles]. A Happy link titled `button` is
 * one; a settings link that is malformed or has a blank label, and a
 * malformed Happy link asking to be a button, are their label as inert text
 * (API.md, "Buttons", "Settings links").
 */
private fun link(text: String, target: String, styles: Set<SpanStyle> = emptySet()): MarkdownSpan {
    val parts = LINK_TARGET.matchEntire(target.trim())
    val url = parts?.let { it.groups[1]?.value ?: it.groups[2]?.value } ?: target
    val title = parts?.let { it.groups[3] ?: it.groups[4] ?: it.groups[5] }?.value
    val link = HappyUrls.parse(url)?.link
    val button = title == "button" && HappyUrls.owns(url)
    val inert = (button && link == null) || (SETTINGS_HOST.containsMatchIn(url) && (link == null || text.isBlank()))
    if (inert) return MarkdownSpan(styles, text)
    // A Happy reference the reader's references resolved (HappyReferences.MENTION_TITLE) is a mention chip.
    val chip = title == com.slopus.happy.references.HappyReferences.MENTION_TITLE && link != null && text.isNotEmpty()
    // A link with no words of its own (`[](url)` that nothing named) shows its address.
    return MarkdownSpan(if (chip) styles + SpanStyle.Mention else styles, text.ifEmpty { url }, url, button = button)
}

/**
 * [blocks] with [block] added, its buttons lifted out after it
 * ([MarkdownBlock.Buttons]); a block that was nothing but buttons leaves
 * only them.
 */
private fun MutableList<MarkdownBlock>.addLifting(block: MarkdownBlock) {
    val buttons = ArrayList<MarkdownSpan>()
    fun keep(spans: List<MarkdownSpan>): List<MarkdownSpan> {
        if (spans.none { it.button }) return spans
        val kept = ArrayList<MarkdownSpan>()
        var lifted = false
        for (span in spans) {
            if (span.button) {
                buttons += span
                lifted = true
                continue
            }
            // The words either side of a lifted button meet with one space between them.
            val joined = if (lifted && (kept.isEmpty() || kept.last().text.lastOrNull()?.isWhitespace() == true)) span.copy(text = span.text.trimStart()) else span
            if (joined.text.isNotEmpty()) kept += joined
            lifted = lifted && joined.text.isEmpty()
        }
        kept.firstOrNull()?.let { kept[0] = it.copy(text = it.text.trimStart()) }
        kept.lastOrNull()?.let { kept[kept.lastIndex] = it.copy(text = it.text.trimEnd()) }
        return kept.filter { it.text.isNotEmpty() }
    }
    val kept: MarkdownBlock? = when (block) {
        is MarkdownBlock.Text -> keep(block.content).takeIf { spans -> spans.any { it.text.isNotBlank() } }?.let { MarkdownBlock.Text(it) }
        is MarkdownBlock.Header -> keep(block.content).takeIf { spans -> spans.any { it.text.isNotBlank() } }?.let { MarkdownBlock.Header(block.level, it) }
        is MarkdownBlock.BulletList -> MarkdownBlock.BulletList(block.items.map { it.copy(spans = keep(it.spans)) })
        is MarkdownBlock.NumberedList -> MarkdownBlock.NumberedList(block.items.map { it.copy(spans = keep(it.spans)) })
        else -> block
    }
    if (buttons.isEmpty()) {
        add(block)
        return
    }
    kept?.let(::add)
    add(MarkdownBlock.Buttons(buttons))
}

/** Splits a pipe row into cells, dropping only the empty cells the outer pipes make. */
private fun splitTableRow(line: String): List<String> {
    var cells = line.trim().split('|').map { it.trim() }
    if (cells.isNotEmpty() && cells.first() == "") cells = cells.drop(1)
    if (cells.isNotEmpty() && cells.last() == "") cells = cells.dropLast(1)
    return cells
}

private fun parseTable(lines: List<String>, startIndex: Int, spans: (String) -> List<MarkdownSpan>): Pair<MarkdownBlock.Table?, Int> {
    var index = startIndex
    val tableLines = ArrayList<String>()
    // Blank lines between rows are skipped: models often put them there.
    while (index < lines.size) {
        if ('|' in lines[index]) {
            tableLines.add(lines[index])
            index++
        } else if (lines[index].isBlank()) {
            index++
        } else {
            break
        }
    }
    if (tableLines.size < 2) return null to startIndex
    val separator = tableLines[1].trim()
    if (!TABLE_SEPARATOR.matches(separator) || '-' !in separator) return null to startIndex
    val headers = splitTableRow(tableLines[0]).map(spans)
    if (headers.isEmpty()) return null to startIndex
    val rows = tableLines.drop(2).map { row -> splitTableRow(row).map(spans) }.filter { it.isNotEmpty() }
    return MarkdownBlock.Table(headers, rows) to index
}

private fun String.indent(): Int = length - trimStart().length

/** A quote's line without its `>` and the one space after it. */
private fun unquote(line: String): String = line.trimStart().removePrefix(">").removePrefix(" ")

fun parseMarkdownBlocks(markdown: String, frontmatter: Boolean = false): List<MarkdownBlock> =
    parseBlocks(markdown, frontmatter, message = false, mask = null)

private fun parseBlocks(markdown: String, frontmatter: Boolean, message: Boolean, mask: MessageMathMask?): List<MarkdownBlock> {
    fun spans(text: String, header: Boolean = false): List<MarkdownSpan> =
        parseMarkdownSpans(text, header).let { mask?.spans(it) ?: it }
    val blocks = ArrayList<MarkdownBlock>()
    val lines = markdown.split('\n')
    var index = 0
    if (frontmatter) {
        MarkdownFrontmatter.closingLine(lines)?.let { close ->
            val yaml = MarkdownFrontmatter.content(lines, close)
            // Frontmatter that says nothing draws nothing.
            if (yaml.isNotBlank()) blocks.add(MarkdownBlock.CodeBlock("yaml", yaml))
            index = close + 1
        }
    }
    outer@ while (index < lines.size) {
        val line = lines[index]
        index++

        for (level in 1..6) {
            if (line.startsWith("#".repeat(level) + " ")) {
                blocks.addLifting(MarkdownBlock.Header(level, spans(line.substring(level + 1).trim(), true)))
                continue@outer
            }
        }

        val trimmed = line.trim()

        val fence = if (message) messageFence(line) else null
        if (fence != null || !message && trimmed.startsWith("```")) {
            val language = if (fence != null) fence.language else trimmed.substring(3).trim().ifEmpty { null }
            val content = ArrayList<String>()
            while (index < lines.size) {
                val next = lines[index]
                index++
                if (fence?.closes(next) ?: (next.trim() == "```")) break
                content.add(next)
            }
            val text = content.joinToString("\n")
            blocks.add(if (language == "mermaid") MarkdownBlock.Mermaid(text) else MarkdownBlock.CodeBlock(language, text))
            continue
        }

        // A message's run of `>` lines is one quote, what it quotes read as a message is; a nested quote is one of its blocks.
        if (message && trimmed.startsWith(">")) {
            val quoted = arrayListOf(unquote(line))
            while (index < lines.size && lines[index].trimStart().startsWith(">")) {
                quoted.add(unquote(lines[index]))
                index++
            }
            val inner = quoted.joinToString("\n")
            val quote = parseBlocks(inner, frontmatter = false, message = true, mask = mask)
            if (quote.isNotEmpty()) blocks.add(MarkdownBlock.Quote(quote, (mask?.literal(inner) ?: inner).trim()))
            continue
        }

        if (trimmed == "---") {
            blocks.add(MarkdownBlock.HorizontalRule)
            continue
        }

        if (trimmed.startsWith("<options>")) {
            val items = ArrayList<String>()
            while (index < lines.size) {
                val next = lines[index]
                index++
                if (next.trim() == "</options>") break
                OPTION.find(next)?.let { items.add(it.groupValues[1]) }
            }
            if (items.isNotEmpty()) blocks.add(MarkdownBlock.Options(items))
            continue
        }

        IMAGE.find(trimmed)?.let { match ->
            val alt = match.groupValues[1]
            blocks.add(MarkdownBlock.Image(mask?.literal(alt) ?: alt, match.groupValues[2].trim()))
            continue@outer
        }

        NUMBERED.find(trimmed)?.let { first ->
            data class Line(val number: Int, val indent: Int, val content: String)
            val all = arrayListOf(Line(first.groupValues[1].toIntOrNull() ?: 0, line.indent(), trimmed.substring(first.value.length)))
            while (index < lines.size) {
                val raw = lines[index]
                val nextTrimmed = raw.trim()
                val next = NUMBERED.find(nextTrimmed) ?: break
                all.add(Line(next.groupValues[1].toIntOrNull() ?: 0, raw.indent(), nextTrimmed.substring(next.value.length)))
                index++
            }
            val base = all.minOf { it.indent }
            blocks.addLifting(MarkdownBlock.NumberedList(all.map { MarkdownBlock.NumberedItem(it.number, Math.floorDiv(it.indent - base, 2), spans(it.content)) }))
            continue@outer
        }

        // Depth counts from the list's least indented item, never its first: a list can
        // open on a nested item (sub-bullets under a numbered line, which the numbered
        // list doesn't take) and go back out, and a negative depth is no depth at all.
        BULLET.find(trimmed)?.let { first ->
            val all = arrayListOf(line.indent() to trimmed.substring(first.value.length))
            while (index < lines.size) {
                val raw = lines[index]
                val nextTrimmed = raw.trim()
                val next = BULLET.find(nextTrimmed) ?: break
                all.add(raw.indent() to nextTrimmed.substring(next.value.length))
                index++
            }
            val base = all.minOf { it.first }
            blocks.addLifting(MarkdownBlock.BulletList(all.map { (indent, content) -> MarkdownBlock.ListItem(Math.floorDiv(indent - base, 2), spans(content)) }))
            continue@outer
        }

        if ('|' in trimmed) {
            val (table, next) = parseTable(lines, index - 1) { spans(it) }
            if (table != null) {
                blocks.add(table)
                index = next
                continue@outer
            }
        }

        if (trimmed.isNotEmpty()) blocks.addLifting(MarkdownBlock.Text(spans(trimmed)))
    }
    return blocks
}
