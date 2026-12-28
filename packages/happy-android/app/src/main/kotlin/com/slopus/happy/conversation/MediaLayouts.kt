package com.slopus.happy.conversation

import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.SpanStyle

/**
 * Layout blocks in an agent's text (happy-agent `API.md`, "Media layouts in
 * text"): plain HTML that arranges media the conversation already showed, as
 * `<img src="shots/before.png">` alone or in a `<div>`. An `<img>` names an
 * earlier item by its [MediaItem.Source] and nothing else: it is never read
 * from disk or the network. The HTML itself is never drawn; a block becomes
 * its pictures and its words, in order.
 */
object MediaLayouts {
    sealed interface Segment {
        val text: String

        data class Markdown(override val text: String) : Segment
        /** A block as written; not [complete] when its root never closed or it ends inside a tag. */
        data class Layout(override val text: String, val complete: Boolean) : Segment
    }

    /** What a message's text shows, in order. */
    sealed interface Piece {
        data class Words(val markdown: String) : Piece
        data class Pictures(val items: List<MediaRef>) : Piece
        /** A block's own words, a figure's caption among them. */
        data class Caption(val spans: List<MarkdownSpan>) : Piece {
            val text: String get() = spans.joinToString("") { it.text }
        }
    }

    /** Longer, a block is the Markdown it is (`MAX_MEDIA_LAYOUT_HTML_LENGTH`). */
    const val MAX_HTML = 32 * 1024

    private val ROOTS = listOf("div", "section", "figure", "p", "img")

    /** [text] without its layout blocks, for a line that quotes it; all of it where it is nothing else. */
    fun words(text: String): String {
        if ('<' !in text) return text
        val segments = split(text, crlfFences = true)
        if (segments.none { it is Segment.Layout && it.complete }) return text
        return segments.filterNot { it is Segment.Layout && it.complete }.joinToString("") { it.text }.trim().ifEmpty { text }
    }

    /**
     * [text] as its words and the media its blocks place. A block naming
     * nothing shown is the Markdown it is, and so is one that never closed;
     * still [streaming], that one is held back until it does.
     */
    fun pieces(text: String, streaming: Boolean, shown: (String) -> MediaRef?): List<Piece> {
        val whole = text.trim()
        if (whole.isEmpty()) return emptyList()
        if ('<' !in whole) return listOf(Piece.Words(whole))
        val pieces = ArrayList<Piece>()
        val words = StringBuilder()
        fun flush() {
            words.toString().trim().takeIf { it.isNotEmpty() }?.let { pieces += Piece.Words(it) }
            words.clear()
        }
        var changed = false
        for (segment in split(text, crlfFences = true)) {
            if (segment is Segment.Layout) {
                if (!segment.complete && streaming) {
                    changed = true
                    continue
                }
                val placed = if (segment.complete) parse(if (streaming) written(segment.text) else segment.text, shown) else null
                if (placed != null) {
                    changed = true
                    flush()
                    pieces += placed
                    continue
                }
            }
            words.append(segment.text)
        }
        if (!changed) return listOf(Piece.Words(whole))
        flush()
        return pieces
    }

    /** A block without the tag still arriving after it on its last line. */
    private fun written(block: String): String {
        val last = block.lastIndexOf('<')
        if (block.endsWith('\n') || last < 0 || block.indexOf('>', last) >= 0) return block
        val next = block.getOrNull(last + 1)
        // `2 < 3` starts no tag.
        return if (next == null || isLetter(next) || next in "/!?") block.substring(0, last) else block
    }

    // splitMediaLayoutBlocks (@slopus/happy-agent-client), as iOS's MediaBlocks has it.

    /**
     * The Markdown and the layout blocks in it, in order; joined, they are
     * [text]. A block with no `<img` stays Markdown, and an incomplete one is
     * always last. With [crlfFences] a fence's line may end in CRLF, which
     * the reference takes for no fence.
     */
    fun split(text: String, crlfFences: Boolean = false): List<Segment> {
        val segments = ArrayList<Segment>()
        fun markdown(from: Int, to: Int) {
            if (from >= to) return
            val last = segments.lastOrNull()
            if (last is Segment.Markdown) segments[segments.lastIndex] = Segment.Markdown(last.text + text.substring(from, to))
            else segments += Segment.Markdown(text.substring(from, to))
        }
        var markdownStart = 0
        var lineStart = 0
        var fence: Fence? = null
        val spans = CodeSpans(text, crlfFences)
        var codeUntil = 0
        while (lineStart < text.length) {
            val newline = text.indexOf('\n', lineStart)
            val lineEnd = if (newline < 0) text.length else newline + 1
            val line = text.substring(lineStart, if (newline < 0) text.length else newline)
            val open = fence
            if (open != null) {
                if (closes(line, open)) fence = null
                lineStart = lineEnd
                continue
            }
            fence = opening(line, crlfFences)
            if (fence != null || isBlank(line)) {
                lineStart = lineEnd
                continue
            }
            if (lineStart >= codeUntil) {
                val start = blockStart(line)
                if (start != null) {
                    val block = scan(text, lineStart + start.second, start.first)
                    if (!block.complete) {
                        markdown(markdownStart, lineStart)
                        segments += Segment.Layout(text.substring(lineStart), complete = false)
                        return segments
                    }
                    if (block.image) {
                        markdown(markdownStart, lineStart)
                        segments += Segment.Layout(text.substring(lineStart, block.end), complete = true)
                        markdownStart = block.end
                    }
                    lineStart = block.end
                    continue
                }
                if (newline < 0 && isPartialStart(line)) {
                    markdown(markdownStart, lineStart)
                    segments += Segment.Layout(line, complete = false)
                    return segments
                }
            }
            codeUntil = spans.skip(maxOf(lineStart, codeUntil), lineEnd, codeUntil)
            lineStart = lineEnd
        }
        markdown(markdownStart, text.length)
        return segments
    }

    private class Fence(val marker: Char, val length: Int)

    private fun isBlank(line: String) = line.all { it == ' ' || it == '\t' || it == '\r' }

    /** The root tag a line opens with, at most three spaces in, and where its `<` is. */
    private fun blockStart(line: String): Pair<String, Int>? {
        val indent = line.indexOfFirst { it != ' ' }
        if (indent !in 0..3 || line[indent] != '<') return null
        for (tag in ROOTS) {
            val end = indent + 1 + tag.length
            if (!line.regionMatches(indent + 1, tag, 0, tag.length, ignoreCase = true)) continue
            if (end == line.length || line[end] in "\t\n\u000C\r />") return tag to indent
        }
        return null
    }

    /** A last line that is only `<` and the start of a root tag. */
    private fun isPartialStart(line: String): Boolean {
        val indent = line.indexOfFirst { it != ' ' }
        if (indent !in 0..3 || line[indent] != '<') return false
        val rest = line.substring(indent + 1)
        return rest.all(::isLetter) && ROOTS.any { it.startsWith(rest, ignoreCase = true) }
    }

    private fun fencePrefixEnd(line: String): Int {
        var index = 0
        fun blanks() { while (index < line.length && (line[index] == ' ' || line[index] == '\t')) index++ }
        blanks()
        while (index < line.length && line[index] == '>') {
            index++
            if (index < line.length && (line[index] == ' ' || line[index] == '\t')) index++
        }
        blanks()
        return index
    }

    private fun run(text: String, start: Int): Int {
        var end = start
        while (end < text.length && text[end] == text[start]) end++
        return end - start
    }

    private fun opening(line: String, crlf: Boolean): Fence? {
        val start = fencePrefixEnd(line)
        if (start >= line.length || (line[start] != '`' && line[start] != '~')) return null
        val length = run(line, start)
        if (length < 3) return null
        val info = line.substring(start + length).let { if (crlf) it.removeSuffix("\r") else it }
        if (info.any { it == '\r' || it == '\u2028' || it == '\u2029' } || (line[start] == '`' && '`' in info)) return null
        return Fence(line[start], length)
    }

    private fun closes(line: String, fence: Fence): Boolean {
        val start = fencePrefixEnd(line)
        if (start >= line.length || line[start] != fence.marker) return false
        val length = run(line, start)
        return length >= fence.length && isBlank(line.substring(start + length))
    }

    private fun isLetter(c: Char) = c in 'a'..'z' || c in 'A'..'Z'
    private fun isName(c: Char) = isLetter(c) || c in '0'..'9' || c == '-'

    private class Block(val end: Int, val complete: Boolean, val image: Boolean)

    /** Past the line the root closes on; incomplete when it never closes, or a tag or comment is cut off. */
    private fun scan(text: String, start: Int, root: String): Block {
        val incomplete = Block(text.length, complete = false, image = false)
        var depth = 0
        var image = false
        var index = start
        while (true) {
            index = text.indexOf('<', index)
            if (index < 0) return incomplete
            if (text.startsWith("<!--", index)) {
                val close = text.indexOf("-->", index + 4)
                if (close < 0) return incomplete
                index = close + 3
                continue
            }
            val tag = Tag.at(text, index)
            if (tag == null) {
                index++
                continue
            }
            if (tag.end < 0) return incomplete
            index = tag.end + 1
            if (!tag.closing && tag.name == "img") image = true
            if (tag.name != root) continue
            if (tag.closing) depth-- else if (root != "img") depth++
            if (depth > 0) continue
            val newline = text.indexOf('\n', index)
            return Block(if (newline < 0) text.length else newline + 1, complete = true, image = image)
        }
    }

    /** A tag at a `<`: its lowercase [name] and where its `>` is, -1 when it is cut off. */
    private class Tag(val name: String, val closing: Boolean, val nameEnd: Int, val end: Int) {
        companion object {
            fun at(text: String, index: Int): Tag? {
                val closing = text.getOrNull(index + 1) == '/'
                val start = index + if (closing) 2 else 1
                if (start >= text.length || !isLetter(text[start])) return null
                var end = start
                while (end < text.length && isName(text[end])) end++
                return Tag(text.substring(start, end).lowercase(java.util.Locale.ROOT), closing, end, if (closing) text.indexOf('>', end) else openEnd(text, end))
            }

            /** The `>` ending an open tag, past values quoted after `=`. */
            private fun openEnd(text: String, start: Int): Int {
                var index = start
                var equals = false
                while (index < text.length) {
                    val c = text[index]
                    if (c == '>') return index
                    if ((c == '"' || c == '\'') && equals) {
                        index = text.indexOf(c, index + 1)
                        if (index < 0) return -1
                        equals = false
                    } else if (c == '=') {
                        equals = true
                    } else if (!c.isWhitespace() && c != '\uFEFF') {
                        equals = false
                    }
                    index++
                }
                return -1
            }
        }
    }

    /** Where the code spans opening on a line end, bounded by their paragraph; asked in increasing order. */
    private class CodeSpans(private val text: String, private val crlf: Boolean) {
        private val runs: Map<Int, List<Int>> by lazy {
            val found = HashMap<Int, ArrayList<Int>>()
            var index = text.indexOf('`')
            while (index >= 0) {
                val length = run(text, index)
                found.getOrPut(length) { ArrayList() } += index
                index = text.indexOf('`', index + length)
            }
            found
        }
        private val passed = HashMap<Int, Int>()
        private var paragraph: IntRange? = null
        private var tick = -1

        fun skip(from: Int, lineEnd: Int, codeUntil: Int): Int {
            var until = codeUntil
            var index = from
            while (index < lineEnd) {
                // Kept between lines, so text without code is looked through once.
                if (tick < index) tick = text.indexOf('`', index).let { if (it < 0) text.length else it }
                val next = tick
                if (next >= lineEnd) break
                var slashes = 0
                while (next - slashes - 1 >= index && text[next - slashes - 1] == '\\') slashes++
                if (slashes % 2 == 1) {
                    index = next + 1
                    continue
                }
                val length = run(text, next)
                val close = closing(next + length, length, paragraphEnd(lineEnd))
                index = if (close == null) next + length else close + length
                if (close != null) until = index
            }
            return until
        }

        private fun closing(from: Int, length: Int, end: Int): Int? {
            val list = runs[length] ?: return null
            var count = passed[length] ?: 0
            while (count < list.size && list[count] < from) count++
            passed[length] = count
            return list.getOrNull(count)?.takeIf { it < end }
        }

        private fun paragraphEnd(from: Int): Int {
            paragraph?.let { if (from in it) return it.last }
            var lineStart = from
            var end = text.length
            while (lineStart < text.length) {
                val newline = text.indexOf('\n', lineStart)
                val line = text.substring(lineStart, if (newline < 0) text.length else newline)
                if (isBlank(line) || opening(line, crlf) != null) {
                    end = lineStart
                    break
                }
                if (newline < 0) break
                lineStart = newline + 1
            }
            paragraph = from..end
            return end
        }
    }

    // parseMediaLayoutHtml, as iOS's MediaTree has it.

    private const val MAX_DEPTH = 12
    private const val MAX_HTML_DEPTH = 32
    private const val MAX_NODES = 500
    private const val MAX_TEXT = 8000
    private const val MAX_ALT = 1000

    private val BLOCKS = setOf("div", "section", "figure", "figcaption", "p")
    private val TAGS = BLOCKS + setOf("span", "strong", "em", "code")
    /** Left out together with everything inside them. */
    private val DROPPED = setOf(
        "applet", "area", "audio", "base", "button", "canvas", "dialog", "embed", "form", "frame", "frameset", "head", "iframe", "input",
        "link", "map", "math", "meta", "noscript", "object", "option", "portal", "script", "select", "slot", "source", "style", "svg",
        "template", "textarea", "title", "track", "video",
    )

    private sealed interface Node {
        class Words(val text: String) : Node
        class Picture(val ref: MediaRef) : Node
        class Element(val tag: String, val style: Map<String, String>, val children: List<Node>) : Node
        data object Break : Node
        /** Where an element the subset lacks, unwrapped, starts or ends a line: a list's item, a heading. */
        data object Edge : Node
    }

    /** A block's pictures, neighbours together, and its words between them; null when it shows nothing [shown], or lost something to a limit. */
    internal fun parse(html: String, shown: (String) -> MediaRef?): List<Piece>? {
        if (html.length > MAX_HTML) return null
        val walk = Walk(shown)
        val root = walk.children((MediaHtml.body(html) ?: return null).children, false, 0, 0)
        if (walk.truncated || walk.placed.isEmpty()) return null
        return Flow().apply { add(root, emptySet()); end() }.pieces.takeIf { it.isNotEmpty() }
    }

    /** The reference's walk over the document, with its budgets. */
    private class Walk(val shown: (String) -> MediaRef?) {
        val placed = HashSet<String>()
        var truncated = false
        private var nodes = 0
        private var said = 0

        private fun count(): Boolean {
            if (nodes >= MAX_NODES) truncated = true else nodes++
            return !truncated
        }

        fun children(of: List<MediaHtml.Child>, ignoresWhitespace: Boolean, depth: Int, htmlDepth: Int): List<Node> {
            val into = ArrayList<Node>()
            for (child in of) convert(child, depth, htmlDepth, into)
            return tidy(into, ignoresWhitespace)
        }

        private fun convert(child: MediaHtml.Child, depth: Int, htmlDepth: Int, into: MutableList<Node>) {
            if (truncated) return
            if (child is MediaHtml.Text) {
                val text = collapse(child.value)
                if (!count()) return
                said += text.length
                if (said > MAX_TEXT) truncated = true
                into += Node.Words(text)
                return
            }
            val element = child as MediaHtml.Element
            val tag = element.name
            if (htmlDepth >= MAX_HTML_DEPTH) truncated = true
            if (!count() || tag in DROPPED) return
            if (tag == "img") {
                val ref = element.attributes["src"]?.let(shown) ?: return
                if (!placed.add(ref.key)) return
                said += minOf(collapse(element.attributes["alt"].orEmpty()).trim().length, MAX_ALT, MAX_TEXT - said)
                if (style(element.attributes["style"])["display"] != "none") into += Node.Picture(ref)
                return
            }
            if (tag == "br") {
                into += Node.Break
                return
            }
            if (tag !in TAGS || depth >= MAX_DEPTH) {
                val edge = tag in MediaHtml.blocks
                if (edge) into += Node.Edge
                for (inner in element.children) convert(inner, depth, htmlDepth + 1, into)
                if (edge) into += Node.Edge
                return
            }
            val style = style(element.attributes["style"])
            val flows = style["display"].orEmpty().let { "flex" in it || "grid" in it }
            into += Node.Element(tag, style, children(element.children, flows, depth + 1, htmlDepth + 1))
        }

        /** Neighbouring text joined; whitespace that only separates blocks, starts or ends a list, or sits between a flex or grid's items, dropped. */
        private fun tidy(nodes: List<Node>, ignoresWhitespace: Boolean): List<Node> {
            val joined = ArrayList<Node>()
            var index = 0
            while (index < nodes.size) {
                val node = nodes[index]
                if (node !is Node.Words) {
                    joined += node
                    index++
                    continue
                }
                val text = StringBuilder()
                while (index < nodes.size) text.append((nodes[index] as? Node.Words ?: break).text).also { index++ }
                joined += Node.Words(text.toString().replace(SPACES, " "))
            }
            fun parts(node: Node?) = node == null || node === Node.Edge || (node is Node.Element && node.tag in BLOCKS)
            return joined.filterIndexed { at, node ->
                node !is Node.Words || node.text != " " || !(ignoresWhitespace || parts(joined.getOrNull(at - 1)) || parts(joined.getOrNull(at + 1)))
            }
        }
    }

    /** Lays a block's tree out as pictures and lines of words. The arrangement its styles ask for isn't drawn; what they hide is hidden. */
    private class Flow {
        val pieces = ArrayList<Piece>()
        private val pictures = ArrayList<MediaRef>()
        private val words = ArrayList<MarkdownSpan>()

        fun add(nodes: List<Node>, styles: Set<SpanStyle>) {
            for (node in nodes) when (node) {
                is Node.Words -> {
                    // Spaces run together across what styles part, and are none at a line's ends.
                    val spaced = words.lastOrNull()?.text.let { it == null || it.endsWith(' ') || it.endsWith('\n') }
                    val text = if (spaced) node.text.trimStart(' ') else node.text
                    if (text.isNotEmpty()) words += MarkdownSpan(styles, text)
                }
                Node.Break -> {
                    words.lastOrNull()?.let { if (it.text.endsWith(' ')) words[words.lastIndex] = it.copy(text = it.text.trimEnd(' ')) }
                    words += MarkdownSpan(emptySet(), "\n")
                }
                Node.Edge -> endWords()
                is Node.Picture -> {
                    endWords()
                    pictures += node.ref
                }
                is Node.Element -> {
                    val display = node.style["display"]
                    if (display == "none") continue
                    val parts = node.tag in BLOCKS || (display != null && display != "inline")
                    if (parts) endWords()
                    add(node.children, styled(styles, node))
                    if (parts) endWords()
                }
            }
        }

        fun end() {
            endWords()
            endPictures()
        }

        private fun styled(styles: Set<SpanStyle>, node: Node.Element): Set<SpanStyle> {
            val next = LinkedHashSet(styles)
            fun set(style: SpanStyle, on: Boolean) = if (on) next.add(style) else next.remove(style)
            when (node.tag) {
                "strong" -> next += SpanStyle.Bold
                "em" -> next += SpanStyle.Italic
                "code" -> next += SpanStyle.Code
            }
            node.style["font-weight"]?.let { set(SpanStyle.Bold, it == "bold" || it == "bolder" || (it.toIntOrNull() ?: 0) >= 600) }
            node.style["font-style"]?.let { set(SpanStyle.Italic, it != "normal") }
            return next
        }

        private fun endPictures() {
            if (pictures.isNotEmpty()) pieces += Piece.Pictures(pictures.toList())
            pictures.clear()
        }

        private fun endWords() {
            if (words.all { it.text.all { c -> blank(c) || c == '\u00A0' } }) return words.clear()
            val first = words.indexOfFirst { it.text.any { c -> !blank(c) } }
            val last = words.indexOfLast { it.text.any { c -> !blank(c) } }
            if (first >= 0) {
                endPictures()
                val kept = ArrayList(words.subList(first, last + 1))
                kept[0] = kept[0].copy(text = kept[0].text.trimStart(::blank))
                kept[kept.lastIndex] = kept.last().copy(text = kept.last().text.trimEnd(::blank))
                pieces += Piece.Caption(kept)
            }
            words.clear()
        }

        private fun blank(c: Char) = c == ' ' || c == '\n'
    }

    private val SPACES = Regex("[\\t\\n\\u000C\\r ]+")
    private fun collapse(text: String) = text.replace(SPACES, " ")

    private val COMMENT = Regex("/\\*[\\s\\S]*?(?:\\*/|$)")
    private val DISPLAY = setOf("block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "none")
    private val WEIGHT = Regex("normal|bold|bolder|lighter|0*(?:[1-9][0-9]{0,2}|1000)")
    private val SLANT = setOf("normal", "italic", "oblique")

    /** What of a `style` attribute decides which words show and how: valid declarations only, the last of each. One with an escape or a quote is left out whole. */
    private fun style(source: String?): Map<String, String> {
        if (source == null || source.any { it == '\\' || it == '"' || it == '\'' }) return emptyMap()
        val style = HashMap<String, String>()
        for (declaration in source.replace(COMMENT, " ").split(';')) {
            val property = MediaHtml.lowercase(declaration.substringBefore(':').trim())
            val value = MediaHtml.lowercase(declaration.substringAfter(':', "").trim())
            val valid = when (property) {
                "display" -> value in DISPLAY
                "font-weight" -> WEIGHT.matches(value)
                "font-style" -> value in SLANT
                else -> false
            }
            if (valid) style[property] = value
        }
        return style
    }
}
