package com.slopus.happy.chat.markdown

/** A candidate, not a validation result. Its MarkdownSpan.text keeps the original delimiters. */
data class MessageMath(val latex: String, val display: Boolean)

private val UNSUPPORTED_TEX = Regex("""\\(?:gdef|xdef|edef|def|let|futurelet|global|newcommand|renewcommand|providecommand|csname|expandafter|input|include|includegraphics|url|href|html[A-Za-z]*)\b""")

/** A cheap work limit before calling the native TeX parser on untrusted chat. */
internal fun acceptsMessageMath(tex: String): Boolean {
    if (tex.length !in 1..2048 || tex.isBlank() || '\u0000' in tex || UNSUPPORTED_TEX.containsMatchIn(tex)) return false
    var depth = 0
    var scripts = 0
    var commands = 0
    var escaped = false
    for (ch in tex) {
        if (escaped) {
            escaped = false
            continue
        }
        when (ch) {
            '\\' -> {
                if (++commands > 128) return false
                escaped = true
            }
            '{' -> if (++depth > 32) return false
            '}' -> if (--depth < 0) return false
            '^', '_' -> if (++scripts > 128) return false
        }
    }
    return depth == 0 && !escaped
}

private val FENCE = Regex("^[ \\t]*(`{3,}|~{3,})(.*)$")

internal class MessageFence(private val marker: String, val language: String?) {
    fun closes(line: String): Boolean {
        val trimmed = line.trim()
        return trimmed.length >= marker.length && trimmed.all { it == marker.first() }
    }
}

internal fun messageFence(line: String): MessageFence? {
    val match = FENCE.matchEntire(line.removeSuffix("\r")) ?: return null
    return MessageFence(match.groupValues[1], match.groupValues[2].trim().ifEmpty { null })
}

/**
 * Mask math (and code spans) before the line-oriented Markdown parser sees it. This keeps a
 * TeX `*`, `|` or newline from forming emphasis, a table or an extra block. The mask comes
 * from a character absent from the message and is restored before anything is shown or copied.
 */
internal class MessageMathMask private constructor(
    val markdown: String,
    private val pattern: Regex,
    private val tokens: List<Token>,
) {
    private data class Token(val source: String, val math: MessageMath? = null, val code: Boolean = false)

    fun literal(text: String): String = pattern.replace(text) { tokens[it.groupValues[1].toInt()].source }

    fun spans(spans: List<MarkdownSpan>): List<MarkdownSpan> = spans.flatMap { span ->
        if (span.button || SpanStyle.Code in span.styles) return@flatMap listOf(span.copy(text = literal(span.text)))
        val matches = pattern.findAll(span.text).iterator()
        if (!matches.hasNext()) return@flatMap listOf(span)
        buildList {
            var from = 0
            for (match in matches) {
                if (match.range.first > from) add(span.copy(text = span.text.substring(from, match.range.first)))
                val token = tokens[match.groupValues[1].toInt()]
                val styles = if (token.code) span.styles + SpanStyle.Code else span.styles
                add(span.copy(text = token.source, styles = styles, math = token.math))
                from = match.range.last + 1
            }
            if (from < span.text.length) add(span.copy(text = span.text.substring(from)))
        }
    }

    companion object {
        fun read(source: String): MessageMathMask? {
            if (source.none { it == '$' || it == '\\' || it == '`' }) return null
            val occupied = source.filter { it in '\uE000'..'\uF8FF' }.toSet()
            val marker = ('\uE000'..'\uF8FF').firstOrNull { it !in occupied } ?: return null
            val tokens = ArrayList<Token>()
            val out = StringBuilder(source.length)
            var copied = 0
            fun mask(start: Int, end: Int, token: Token): Int {
                out.append(source, copied, start).append(marker).append(tokens.size).append(marker)
                tokens += token
                copied = end
                return end
            }
            var i = 0
            while (i < source.length) {
                if (i == 0 || source[i - 1] == '\n') {
                    val end = source.lineEnd(i)
                    val line = source.substring(i, end)
                    val fence = messageFence(line)
                    if (fence != null || line.trim().startsWith("<options>")) {
                        i = source.afterBlock(end) { closing ->
                            fence?.closes(closing) ?: (closing.trim() == "</options>")
                        }
                        continue
                    }
                }
                val ch = source[i]
                if (ch == '`') {
                    val openEnd = source.runEnd(i, '`')
                    val end = source.codeEnd(openEnd, openEnd - i)
                    if (end != null) {
                        val body = source.substring(openEnd, end - (openEnd - i)).replace("\r\n", " ").replace('\n', ' ')
                        val text = if (body.startsWith(' ') && body.endsWith(' ') && body.isNotBlank()) body.drop(1).dropLast(1) else body
                        i = mask(i, end, Token(text, code = true))
                    } else {
                        // The existing chat parser treats an open code span through end of line as code.
                        i = source.lineEnd(openEnd)
                    }
                    continue
                }
                if (ch == ']' && source.getOrNull(i + 1) == '(') {
                    val end = source.linkEnd(i + 2)
                    if (end != null) {
                        i = end
                        continue
                    }
                }
                if (ch == 'h' && (source.startsWith("https://", i) || source.startsWith("http://", i))) {
                    while (i < source.length && !source[i].isWhitespace() && source[i] != '<' && source[i] != '>' && source[i] != '`') i++
                    continue
                }
                val next = source.getOrNull(i + 1)
                if (ch == '\\' && next == '$') {
                    val end = source.runEnd(i + 1, '$')
                    i = mask(i, end, Token(source.substring(i + 1, end)))
                    continue
                }
                if (ch == '\\' && next == '\\') {
                    if (source.getOrNull(i + 2)?.let { it in "([)]" } == true) {
                        i = mask(i, i + 3, Token(source.substring(i + 1, i + 3)))
                    } else {
                        i += 2
                    }
                    continue
                }
                val delimiter = when {
                    ch == '$' && next == '$' -> Delimiter.DisplayDollar
                    ch == '$' -> Delimiter.InlineDollar
                    ch == '\\' && next == '(' -> Delimiter.Parentheses
                    ch == '\\' && next == '[' -> Delimiter.Brackets
                    else -> null
                }
                if (delimiter != null) {
                    val body = i + delimiter.length
                    val close = source.mathEnd(body, delimiter)
                    if (close != null) {
                        val end = close + delimiter.length
                        i = mask(i, end, Token(source.substring(i, end), MessageMath(source.substring(body, close).trim(), delimiter.display)))
                        continue
                    }
                    if (ch == '$') {
                        i = source.runEnd(i, '$')
                        continue
                    }
                }
                // An escaped Markdown character cannot start another construct here.
                i += if (ch == '\\' && next == '`') 2 else 1
            }
            if (tokens.isEmpty()) return null
            out.append(source, copied, source.length)
            return MessageMathMask(out.toString(), Regex("$marker([0-9]+)$marker"), tokens)
        }
    }
}

private enum class Delimiter(val length: Int, val display: Boolean, val bracket: Char? = null) {
    InlineDollar(1, false), DisplayDollar(2, true), Parentheses(2, false, ')'), Brackets(2, true, ']'),
}

// Keep failed delimiter probes bounded as a reply streams. The engine has its own smaller limit.
private const val MAX_MATH_SCAN = 16_384

private fun String.mathEnd(body: Int, delimiter: Delimiter): Int? {
    if (body >= length) return null
    val single = delimiter == Delimiter.InlineDollar
    if (delimiter.bracket == null && this[body] == '$') return null // an opening run of three or more
    if (single && this[body].isWhitespace()) return null
    val startsLikePrice = single && this[body] in '0'..'9'
    var i = body
    var nonblank = false
    while (i < length && i - body <= MAX_MATH_SCAN) {
        val ch = this[i]
        when {
            ch == '\\' -> {
                val next = getOrNull(i + 1)
                if (nonblank && next != null && next == delimiter.bracket) return i
                // A second unescaped opener of this kind cannot be valid TeX within the first.
                if (delimiter.bracket == ')' && next == '(' || delimiter.bracket == ']' && next == '[') return null
                nonblank = true
                i += if (next == '\n' || next == null) 1 else 2
            }
            ch == '$' && delimiter.bracket == null -> {
                val end = runEnd(i, '$')
                val after = getOrNull(end)
                val atSpace = this[i - 1].isWhitespace()
                if (nonblank && end - i == delimiter.length &&
                    (!single || !atSpace && after?.let { it in '0'..'9' } != true)
                ) return i
                // Don't let a price absorb a later formula: "$5, then $x$".
                if (startsLikePrice && after?.isWhitespace() == false) return null
                nonblank = true
                i = end
            }
            ch == '\n' -> {
                val nextLine = substring(i + 1, lineEnd(i + 1))
                if (nextLine.isBlank() || messageFence(nextLine) != null || nextLine.trim().startsWith("<options>")) return null
                i++
            }
            else -> {
                nonblank = nonblank || !ch.isWhitespace()
                i++
            }
        }
    }
    return null
}

private fun String.lineEnd(start: Int): Int = indexOf('\n', start).let { if (it < 0) length else it }

private fun String.runEnd(start: Int, char: Char): Int {
    var end = start
    while (getOrNull(end) == char) end++
    return end
}

private fun String.afterBlock(openEnd: Int, closes: (String) -> Boolean): Int {
    var line = openEnd + 1
    while (line < length) {
        val end = lineEnd(line)
        if (closes(substring(line, end))) return end + 1
        line = end + 1
    }
    return length
}

private fun String.codeEnd(start: Int, count: Int): Int? {
    var line = start
    var tick = indexOf('`', start)
    while (line < length && line - start <= MAX_MATH_SCAN) {
        val end = lineEnd(line)
        if (line != start) {
            val text = substring(line, end)
            if (text.isBlank() || messageFence(text) != null) return null
        }
        while (tick in line until end) {
            val run = runEnd(tick, '`')
            if (run - tick == count) return run
            tick = indexOf('`', run)
        }
        if (tick < 0) return null
        line = end + 1
    }
    return null
}

private fun String.linkEnd(start: Int): Int? {
    var nested = 0
    for (i in start until lineEnd(start)) when (this[i]) {
        '(' -> nested++
        ')' -> if (nested-- == 0) return i + 1
    }
    return null
}
