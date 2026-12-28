package com.slopus.happy.conversation

/**
 * HTML read into a document the way a browser reads it, as far as layout HTML
 * needs (iOS's `MediaHTML`): the tokenizer's tags, attributes, character
 * references and raw text, and the tree builder's "in body" rules with their
 * repairs: implied end tags, paragraphs closed by blocks, the adoption agency
 * for misnested formatting and its reconstruction, and the HTML that breaks
 * out of an `<svg>` or a `<math>`. Tables and forms are read as ordinary
 * elements. [MediaLayouts.parse] walks what this builds the way the reference
 * walks parse5's tree.
 */
internal object MediaHtml {
    sealed interface Child

    class Text(first: String) : Child {
        private val said = StringBuilder(first)
        val value: String get() = said.toString()
        fun add(more: String) { said.append(more) }
    }

    class Element(val name: String, val attributes: Map<String, String>, /** `svg` or `math` for one of either, itself or inside. */ val foreign: String? = null) : Child {
        val children = ArrayList<Child>()
        var parent: Element? = null

        fun append(element: Element) {
            element.parent?.children?.removeAll { it === element }
            element.parent = this
            children += element
        }

        fun append(text: String) {
            val last = children.lastOrNull()
            if (last is Text) last.add(text) else children += Text(text)
        }
    }

    /** More than this and the document is given up on: far past what a layout may hold, and it bounds the repairs' work. */
    private const val MAX_ELEMENTS = 4_000

    /** The body [html] makes; null for one with more elements than any layout may have. */
    fun body(html: String): Element? {
        val builder = Builder()
        read(html, builder)
        return builder.body.takeIf { builder.made <= MAX_ELEMENTS }
    }

    // Tokens.

    private sealed interface Token {
        class Words(val text: String) : Token
        class Start(val name: String, val attributes: Map<String, String>, val closed: Boolean) : Token
        class End(val name: String) : Token
    }

    /** Elements whose content is text up to their own end tag. */
    private val rawText = setOf("script", "style", "xmp", "iframe", "noembed", "noframes", "noscript", "textarea", "title", "plaintext")
    /** Of those, the ones whose text still decodes character references. */
    private val escapable = setOf("textarea", "title")

    fun isSpace(c: Char) = c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\u000C'
    private fun isLetter(c: Char) = c in 'a'..'z' || c in 'A'..'Z'
    private fun isDigit(c: Char) = c in '0'..'9'

    fun lowercase(text: String) = if (text.none { it in 'A'..'Z' }) text else String(CharArray(text.length) { if (text[it] in 'A'..'Z') text[it] + 32 else text[it] })

    /** Reads [html] into [builder], which says whether raw text can start where it is. */
    private fun read(html: String, builder: Builder) {
        // The input stream: CR and CRLF are LF.
        val s = if ('\r' in html) html.replace("\r\n", "\n").replace('\r', '\n') else html
        val text = StringBuilder()
        var i = 0
        fun flush() {
            if (text.isNotEmpty()) builder.take(Token.Words(decode(text.toString(), inAttribute = false)))
            text.clear()
        }
        fun past(end: Int, length: Int = 1) = if (end < 0) s.length else end + length
        while (i < s.length && builder.made <= MAX_ELEMENTS) {
            val next = s.getOrNull(i + 1)
            if (s[i] != '<' || next == null) {
                text.append(s[i++])
                continue
            }
            if (s.startsWith("<!--", i)) {
                flush()
                val from = i + 4
                i = when {
                    // `<!-->` and `<!--->` end at once.
                    s.startsWith(">", from) -> from + 1
                    s.startsWith("->", from) -> from + 2
                    else -> {
                        val close = s.indexOf("-->", from)
                        val bang = s.indexOf("--!>", from)
                        if (bang >= 0 && (close < 0 || bang < close)) bang + 4 else past(close, 3)
                    }
                }
                continue
            }
            if (s.startsWith("<![CDATA[", i)) {
                flush()
                if (builder.inForeign) {
                    val end = s.indexOf("]]>", i + 9)
                    val body = s.substring(i + 9, if (end < 0) s.length else end)
                    if (body.isNotEmpty()) builder.take(Token.Words(body))
                    i = past(end, 3)
                    continue
                }
            }
            if (next == '!' || next == '?') {
                // A declaration or processing instruction: a bogus comment.
                flush()
                i = past(s.indexOf('>', i + 2))
                continue
            }
            if (next == '/') {
                val name = s.getOrNull(i + 2)
                if (name == null) {
                    text.append("</")
                    i += 2
                    continue
                }
                flush()
                if (!isLetter(name)) {
                    i = past(s.indexOf('>', i + 2))
                    continue
                }
                val tag = tag(s, i + 2) ?: return
                builder.take(Token.End(tag.name))
                i = tag.end
                continue
            }
            if (!isLetter(next)) {
                text.append(s[i++])
                continue
            }
            flush()
            val tag = tag(s, i + 1) ?: return
            builder.take(Token.Start(tag.name, tag.attributes, tag.closed))
            i = tag.end
            if (tag.name !in rawText || builder.inForeign || (builder.inSelect && tag.name != "script")) continue
            // Raw text: everything to `</name` followed by a space, `/` or `>`.
            var end = i
            while (true) {
                end = if (tag.name == "plaintext") -1 else s.indexOf("</" + tag.name, end, ignoreCase = true)
                if (end < 0) break
                val after = s.getOrNull(end + 2 + tag.name.length)
                if (after == null || isSpace(after) || after == '/' || after == '>') break
                end++
            }
            val body = s.substring(i, if (end < 0) s.length else end)
            if (body.isNotEmpty()) builder.take(Token.Words(if (tag.name in escapable) decode(body, inAttribute = false) else body))
            if (end < 0) return
            val closing = tag(s, end + 2) ?: return
            builder.take(Token.End(closing.name))
            i = closing.end
        }
        flush()
    }

    private class Tag(val name: String, val attributes: Map<String, String>, val closed: Boolean, val end: Int)

    /** The tag whose name starts at [start], and where it ends; null when the input ends inside it. */
    private fun tag(s: String, start: Int): Tag? {
        var j = start
        while (j < s.length && !isSpace(s[j]) && s[j] != '/' && s[j] != '>') j++
        val name = lowercase(s.substring(start, j))
        val attributes = LinkedHashMap<String, String>()
        // Whether an unquoted value ended here: a `/` that ends one is its own.
        var valued = false
        while (j < s.length) {
            val c = s[j]
            if (isSpace(c) || c == '/') {
                j++
                valued = false
                continue
            }
            if (c == '>') return Tag(name, attributes, s[j - 1] == '/' && !valued, j + 1)
            valued = false
            val from = j++
            while (j < s.length && !isSpace(s[j]) && s[j] != '/' && s[j] != '>' && s[j] != '=') j++
            val attribute = lowercase(s.substring(from, j))
            while (j < s.length && isSpace(s[j])) j++
            var value = ""
            if (j < s.length && s[j] == '=') {
                j++
                while (j < s.length && isSpace(s[j])) j++
                if (j < s.length && (s[j] == '"' || s[j] == '\'')) {
                    val end = s.indexOf(s[j], j + 1)
                    if (end < 0) return null
                    value = s.substring(j + 1, end)
                    j = end + 1
                } else {
                    val raw = j
                    while (j < s.length && !isSpace(s[j]) && s[j] != '>') j++
                    value = s.substring(raw, j)
                    valued = true
                }
            }
            // The first of a repeated attribute wins.
            if (attribute !in attributes) attributes[attribute] = decode(value, inAttribute = true)
        }
        return null
    }

    // Character references.

    /** Latin-1's names, from U+00A0 to U+00FF: the ones HTML also reads without their semicolon. */
    private val latin = (
        "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot " +
            "cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml " +
            "Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
            "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute " +
            "ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
        ).split(' ').withIndex().associate { (index, name) -> name to (0xA0 + index).toChar().toString() }
    private val legacy = latin + mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "AMP" to "&", "LT" to "<", "GT" to ">", "QUOT" to "\"", "COPY" to "©", "REG" to "®",
    )
    /** Every other name HTML 4 has, `apos`, and some of HTML 5's. */
    private val named = legacy + (
        "apos ' OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η " +
            "Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν Xi Ξ Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω " +
            "alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π rho ρ " +
            "sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω thetasym ϑ upsih ϒ piv ϖ ensp \u2002 emsp \u2003 thinsp \u2009 " +
            "zwnj \u200C zwj \u200D lrm \u200E rlm \u200F ndash – mdash — lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † Dagger ‡ " +
            "bull • hellip … permil ‰ prime ′ Prime ″ lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro € image ℑ weierp ℘ real ℜ trade ™ alefsym ℵ " +
            "larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔ forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ " +
            "notin ∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗ radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ " +
            "asymp ≈ ne ≠ equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ lceil ⌈ rceil ⌉ lfloor ⌊ " +
            "rfloor ⌋ lang ⟨ rang ⟩ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦ " +
            // Of HTML 5's, all of ASCII's, which a path or a style may be written with, and the signs a caption is likely to have.
            "Tab \u0009 NewLine \u000A excl ! num # dollar \u0024 percnt % lpar ( rpar ) ast * midast * plus + comma , period . sol / " +
            "colon : semi ; equals = quest ? commat @ lsqb [ lbrack [ bsol \u005C rsqb ] rbrack ] Hat ^ lowbar _ UnderBar _ grave ` " +
            "DiacriticalGrave ` lcub { lbrace { verbar | vert | VerticalLine | rcub } rbrace } check ✓ checkmark ✓ cross ✗ star ☆ starf ★ " +
            "bigstar ★ phone ☎ female ♀ male ♂ hyphen ‐ dash ‐ horbar ― leftarrow ← uparrow ↑ rightarrow → downarrow ↓ leftrightarrow ↔ " +
            "longrightarrow ⟶ Rightarrow ⇒ Leftarrow ⇐ approx ≈ leq ≤ geq ≥ half ½ frac13 ⅓ frac23 ⅔ frac15 ⅕ frac18 ⅛ frac38 ⅜ frac58 ⅝ " +
            "frac78 ⅞ numsp \u2007 puncsp \u2008 hairsp \u200A emsp13 \u2004 emsp14 \u2005 squ □ square □ squf ▪ blacksquare ▪ bigcirc ◯ " +
            "cir ○ blacktriangleright ▸ caret ⁁ inodot ı copysr ℗ numero № ohm Ω mho ℧ angst Å sung ♪ flat ♭ natural ♮ sharp ♯"
        ).split(' ').chunked(2).associate { it[0] to it[1] }

    /** Windows-1252's reading of the C1 range, which numeric references take. */
    private const val C1 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ"

    fun decode(text: String, inAttribute: Boolean): String {
        if ('&' !in text) return text
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            if (text[i] != '&') {
                out.append(text[i++])
                continue
            }
            var j = i + 1
            if (text.getOrNull(j) == '#') {
                j++
                val hex = text.getOrNull(j).let { it == 'x' || it == 'X' }
                if (hex) j++
                val from = j
                var value = 0
                while (j < text.length && (isDigit(text[j]) || (hex && (text[j] in 'a'..'f' || text[j] in 'A'..'F')))) {
                    value = minOf(value * (if (hex) 16 else 10) + Character.digit(text[j], 16), 0x110000)
                    j++
                }
                if (j == from) {
                    out.append(text[i++])
                    continue
                }
                if (text.getOrNull(j) == ';') j++
                when (value) {
                    in 0x80..0x9F -> out.append(C1[value - 0x80])
                    0, in 0xD800..0xDFFF, 0x110000 -> out.append('\uFFFD')
                    else -> out.appendCodePoint(value)
                }
                i = j
                continue
            }
            while (j < text.length && j - i <= 32 && (isLetter(text[j]) || isDigit(text[j]))) j++
            val name = text.substring(i + 1, j)
            val whole = if (text.getOrNull(j) == ';') named[name] else null
            if (whole != null) {
                out.append(whole)
                i = j + 1
                continue
            }
            // The longest name read without its semicolon that the text starts with.
            val length = (minOf(name.length, 6) downTo 2).firstOrNull { name.substring(0, it) in legacy }
            val next = length?.let { text.getOrNull(i + 1 + it) }
            if (length == null || (inAttribute && next != null && (next == '=' || isLetter(next) || isDigit(next)))) {
                out.append(text[i++])
                continue
            }
            out.append(legacy.getValue(name.substring(0, length)))
            i += 1 + length
        }
        return out.toString()
    }

    // Tree construction.

    private fun names(words: String) = words.split(' ').toSet()

    private val special = names(
        "address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd details dir div dl dt " +
            "embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input keygen li " +
            "link listing main marquee menu meta nav noembed noframes noscript object ol p param plaintext pre script search section select " +
            "source style summary table tbody td template textarea tfoot th thead title tr track ul wbr xmp",
    )
    private val formatting = names("a b big code em font i nobr s small strike strong tt u")
    private val closesParagraph = names(
        "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header hgroup main menu nav ol p " +
            "search section summary ul pre listing form hr xmp plaintext",
    )
    /** A table's own parts, which are nothing outside one. */
    private val tableParts = names("caption col colgroup tbody td tfoot th thead tr")
    private val unformatted = names("textarea iframe noembed noframes script style title template base basefont bgsound link meta param source track rb rp rt rtc")
    private val headings = names("h1 h2 h3 h4 h5 h6")
    private val void = names("area base basefont bgsound br col embed hr img input keygen link meta param source track wbr")
    /** What goes in the head while the body has not begun. */
    private val headContent = names("base basefont bgsound link meta title noscript noframes style script template")
    /** Where HTML is read again inside an `<svg>` or a `<math>`; what is inside either is named after it. */
    private val htmlPoints = names("svg:foreignobject svg:desc svg:title")
    private val textPoints = names("math:mi math:mo math:mn math:ms math:mtext")
    private val scoping = names("applet caption html table td th marquee object template math:annotation-xml") + htmlPoints + textPoints
    /** The HTML an `<svg>` or a `<math>` ends at. */
    private val breaksOut = names(
        "b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p pre ruby " +
            "s small span strong strike sub sup table tt u ul var",
    )
    private val impliedEnd = names("dd dt li optgroup option p rb rp rt rtc")
    private val blockEnds = names(
        "address article aside blockquote button center details dialog dir div dl fieldset figcaption figure footer header hgroup listing main " +
            "menu nav ol pre search section summary ul",
    )
    /** Elements a browser sets on lines of their own. */
    val blocks = closesParagraph + headings + names("li dd dt table caption tbody thead tfoot tr")

    private fun isSpecial(element: Element) = element.name in special || (':' in element.name && element.name in scoping)

    private class Builder {
        val body = Element("body", emptyMap())
        /** How many elements were made, the repairs' copies among them. */
        var made = 0
        private val open = arrayListOf(body)
        /** The active formatting elements; null is a marker. */
        private val active = ArrayList<Element?>()
        private var started = false
        /** The form still open: another can't start in it. */
        private var form: Element? = null
        /** A head element whose content is left out until it closes, and how many of its name are open. */
        private var discarding: String? = null
        private var discarded = 0

        private val current get() = open.last()
        /** Inside an `<svg>` or a `<math>`, so not where raw text starts. */
        val inForeign get() = current.foreign != null
        val inSelect get() = open.any { it.name == "select" }

        private fun isOpen(element: Element) = open.any { it === element }

        fun take(token: Token) {
            val skip = discarding
            if (skip != null) {
                if (token is Token.Start && token.name == skip) discarded++
                if (token is Token.End && token.name == skip && --discarded == 0) discarding = null
                return
            }
            if (!started) when (token) {
                is Token.Words -> {
                    // Whitespace before the body is not content.
                    val rest = token.text.dropWhile(::isSpace)
                    if (rest.isEmpty()) return
                    started = true
                    return insert(rest)
                }
                is Token.End -> if (token.name != "br") return else started = true
                is Token.Start -> when (token.name) {
                    "body" -> { started = true; return }
                    "html", "head" -> return
                    in headContent -> {
                        if (token.name !in void) {
                            discarding = token.name
                            discarded = 1
                        }
                        return
                    }
                    else -> started = true
                }
            }
            if (inForeign && foreign(token)) return
            if (inSelect(token)) return
            val part = (token as? Token.Start)?.name ?: (token as? Token.End)?.name
            if (part in tableParts && open.none { it.name == "table" }) return
            when (token) {
                is Token.Words -> insert(token.text)
                is Token.Start -> if (token.name == "svg" || token.name == "math") {
                    reconstruct()
                    insertForeign(token, token.name, token.name)
                } else start(if (token.name == "image") "img" else token.name, token.attributes)
                is Token.End -> end(token.name)
            }
        }

        /** [token] inside a `<select>`, none of which shows: only what closes it matters. */
        private fun inSelect(token: Token): Boolean {
            if (!inSelect) return false
            val leaves = token is Token.Start && (token.name == "input" || token.name == "keygen" || token.name == "textarea")
            if (leaves || (token is Token.Start && token.name == "select") || (token is Token.End && token.name == "select")) popThrough { it.name == "select" }
            return !leaves
        }

        private fun insertForeign(token: Token.Start, name: String, foreign: String) {
            made++
            val element = Element(name, token.attributes, foreign)
            current.append(element)
            if (!token.closed) open += element
        }

        /** Where a start tag or words are HTML again. */
        private fun readsHtml(element: Element) = element.name in htmlPoints || element.name in textPoints ||
            (element.name == "math:annotation-xml" && element.attributes["encoding"]?.let(::lowercase) in setOf("text/html", "application/xhtml+xml"))

        /** [token] by the rules inside an `<svg>` or a `<math>`; false where it is read as HTML. */
        private fun foreign(token: Token): Boolean {
            when (token) {
                is Token.Words -> {
                    if (readsHtml(current)) return false
                    current.append(token.text)
                }
                is Token.Start -> {
                    if (readsHtml(current) && !(current.name in textPoints && (token.name == "mglyph" || token.name == "malignmark"))) return false
                    if (token.name == "svg" && current.name == "math:annotation-xml") return false
                    if (token.name in breaksOut || (token.name == "font" && token.attributes.keys.any { it == "color" || it == "face" || it == "size" })) {
                        while (inForeign && !readsHtml(current)) open.removeAt(open.lastIndex)
                        return false
                    }
                    val kind = current.foreign!!
                    insertForeign(token, "$kind:${token.name}", kind)
                }
                is Token.End -> {
                    if (token.name == "br" || token.name == "p") {
                        while (inForeign && !readsHtml(current)) open.removeAt(open.lastIndex)
                        return false
                    }
                    for (index in open.lastIndex downTo 1) {
                        val kind = open[index].foreign ?: return false
                        if (open[index].name == token.name || open[index].name == "$kind:${token.name}") {
                            open.subList(index, open.size).clear()
                            break
                        }
                    }
                }
            }
            return true
        }

        private fun insert(text: String) {
            val kept = text.replace("\u0000", "")
            if (kept.isEmpty()) return
            reconstruct()
            current.append(kept)
        }

        private fun insert(name: String, attributes: Map<String, String>): Element {
            made++
            return Element(name, attributes).also {
                current.append(it)
                open += it
            }
        }

        private fun start(name: String, attributes: Map<String, String>) {
            when {
                name == "html" || name == "body" || name == "head" || name == "frameset" -> return
                name in headings -> {
                    closeParagraph()
                    if (current.name in headings) open.removeAt(open.lastIndex)
                    insert(name, attributes)
                }
                name == "form" -> if (form == null) {
                    closeParagraph()
                    form = insert(name, attributes)
                }
                name in closesParagraph -> {
                    closeParagraph()
                    insert(name, attributes)
                    if (name in void) open.removeAt(open.lastIndex)
                }
                name == "li" || name == "dd" || name == "dt" -> {
                    for (element in open.asReversed()) {
                        if (if (name == "li") element.name == "li" else element.name == "dd" || element.name == "dt") {
                            generateImpliedEnds(element.name)
                            popThrough { it === element }
                            break
                        }
                        if (isSpecial(element) && element.name != "address" && element.name != "div" && element.name != "p") break
                    }
                    closeParagraph()
                    insert(name, attributes)
                }
                name == "a" -> {
                    lastActive("a")?.let { existing ->
                        adopt("a")
                        active.removeAll { it === existing }
                        open.removeAll { it === existing }
                    }
                    reconstruct()
                    pushActive(insert(name, attributes))
                }
                name == "nobr" -> {
                    reconstruct()
                    if (inScope("nobr")) {
                        adopt("nobr")
                        reconstruct()
                    }
                    pushActive(insert(name, attributes))
                }
                name in formatting -> {
                    reconstruct()
                    pushActive(insert(name, attributes))
                }
                name == "button" -> {
                    if (inScope("button")) {
                        generateImpliedEnds(null)
                        popThrough { it.name == "button" }
                    }
                    reconstruct()
                    insert(name, attributes)
                }
                name == "applet" || name == "marquee" || name == "object" -> {
                    reconstruct()
                    insert(name, attributes)
                    active += null
                }
                // Without a doctype the document is in quirks mode, where a table does not close a paragraph.
                name == "table" -> insert(name, attributes)
                name == "option" || name == "optgroup" -> {
                    if (current.name == "option") open.removeAt(open.lastIndex)
                    reconstruct()
                    insert(name, attributes)
                }
                // These don't take up formatting left open.
                name in unformatted -> {
                    insert(name, attributes)
                    if (name in void) open.removeAt(open.lastIndex)
                }
                else -> {
                    reconstruct()
                    insert(name, attributes)
                    if (name in void) open.removeAt(open.lastIndex)
                }
            }
        }

        private fun end(name: String) {
            when {
                name == "body" || name == "html" -> return
                name == "br" -> start("br", emptyMap())
                name == "p" -> {
                    if (!inScope("p", "button")) insert("p", emptyMap())
                    close("p")
                }
                name == "li" -> if (inScope("li", "ol", "ul")) close("li")
                name == "dd" || name == "dt" -> if (inScope(name)) close(name)
                name in headings -> if (headings.any { inScope(it) }) {
                    generateImpliedEnds(null)
                    popThrough { it.name in headings }
                }
                name == "form" -> {
                    val closing = form ?: return
                    form = null
                    if (!inScope("form")) return
                    generateImpliedEnds(null)
                    // It alone closes: what is still open in it stays open, and in it.
                    open.removeAll { it === closing }
                }
                name in blockEnds -> if (inScope(name)) {
                    generateImpliedEnds(null)
                    popThrough { it.name == name }
                }
                name in formatting -> adopt(name)
                name == "applet" || name == "marquee" || name == "object" -> if (inScope(name)) {
                    generateImpliedEnds(null)
                    popThrough { it.name == name }
                    while (active.isNotEmpty() && active.removeAt(active.lastIndex) != null) Unit
                }
                else -> otherEnd(name)
            }
        }

        /** "Any other end tag". */
        private fun otherEnd(name: String) {
            for (index in open.lastIndex downTo 1) {
                val element = open[index]
                // The local name, as the standard has it: `</title>` closes an `<svg>`'s too.
                if (element.name.substringAfter(':') == name) {
                    open.subList(index, open.size).clear()
                    return
                }
                if (isSpecial(element)) return
            }
        }

        private fun close(name: String) {
            generateImpliedEnds(name)
            popThrough { it.name == name }
        }

        private fun closeParagraph() {
            if (inScope("p", "button")) close("p")
        }

        private fun generateImpliedEnds(except: String?) {
            while (open.size > 1 && current.name in impliedEnd && current.name != except) open.removeAt(open.lastIndex)
        }

        private inline fun popThrough(last: (Element) -> Boolean) {
            while (open.size > 1) if (last(open.removeAt(open.lastIndex))) return
        }

        private fun inScope(name: String, vararg also: String): Boolean {
            for (element in open.asReversed()) {
                if (element.name == name) return true
                if (element.name in scoping || element === body || element.name in also) return false
            }
            return false
        }

        // Active formatting elements.

        private fun lastActive(name: String): Element? {
            for (entry in active.asReversed()) {
                if (entry == null) return null
                if (entry.name == name) return entry
            }
            return null
        }

        /** Pushes, keeping at most three alike since the last marker. */
        private fun pushActive(element: Element) {
            val alike = ArrayList<Int>()
            for (index in active.lastIndex downTo 0) {
                val entry = active[index] ?: break
                if (entry.name == element.name && entry.attributes == element.attributes) alike += index
            }
            if (alike.size >= 3) active.removeAt(alike.last())
            active += element
        }

        private fun reconstruct() {
            val last = active.lastOrNull() ?: return
            if (isOpen(last)) return
            var index = active.lastIndex
            while (index > 0) {
                val previous = active[index - 1] ?: break
                if (isOpen(previous)) break
                index--
            }
            for (position in index..active.lastIndex) {
                val entry = active[position] ?: continue
                active[position] = insert(entry.name, entry.attributes)
                if (made > MAX_ELEMENTS) return
            }
        }

        /** The adoption agency algorithm, for an end tag of [subject]. */
        private fun adopt(subject: String) {
            if (current.name == subject && active.none { it === current }) {
                open.removeAt(open.lastIndex)
                return
            }
            repeat(8) {
                val formatting = lastActive(subject) ?: return otherEnd(subject)
                val formattingIndex = open.indexOfFirst { it === formatting }
                if (formattingIndex < 0) {
                    active.removeAll { it === formatting }
                    return
                }
                if (open.subList(formattingIndex + 1, open.size).any { it.name in scoping }) return
                val furthestIndex = (formattingIndex + 1..open.lastIndex).firstOrNull { isSpecial(open[it]) }
                if (furthestIndex == null) {
                    open.subList(formattingIndex, open.size).clear()
                    active.removeAll { it === formatting }
                    return
                }
                val furthest = open[furthestIndex]
                val common = open[formattingIndex - 1]
                var bookmark = active.indexOfFirst { it === formatting }
                var nodeIndex = furthestIndex
                var lastNode = furthest
                var inner = 0
                while (true) {
                    inner++
                    nodeIndex--
                    val node = open[nodeIndex]
                    if (node === formatting) break
                    var position = active.indexOfFirst { it === node }
                    if (inner > 3 && position >= 0) {
                        active.removeAt(position)
                        if (position < bookmark) bookmark--
                        position = -1
                    }
                    if (position < 0) {
                        open.removeAt(nodeIndex)
                        continue
                    }
                    made++
                    val replacement = Element(node.name, node.attributes)
                    active[position] = replacement
                    open[nodeIndex] = replacement
                    if (lastNode === furthest) bookmark = position + 1
                    replacement.append(lastNode)
                    lastNode = replacement
                }
                common.append(lastNode)
                made++
                val replacement = Element(formatting.name, formatting.attributes)
                for (child in furthest.children) if (child is Element) child.parent = replacement
                replacement.children += furthest.children
                furthest.children.clear()
                furthest.append(replacement)
                val position = active.indexOfFirst { it === formatting }
                if (position >= 0) {
                    active.removeAt(position)
                    if (position < bookmark) bookmark--
                }
                active.add(minOf(bookmark, active.size), replacement)
                open.removeAll { it === formatting }
                open.add(open.indexOfFirst { it === furthest } + 1, replacement)
            }
        }
    }
}
