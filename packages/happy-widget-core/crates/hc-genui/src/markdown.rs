//! Inline Markdown as the spans a render document's `text` carries.

use crate::json::{Json, Object};

/// Whether JavaScript's `\s` matches a character.
pub fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `text` without the leading and trailing whitespace JavaScript's `trim` removes.
pub fn js_trim(text: &str) -> &str {
    text.trim_matches(js_space)
}

/// One span: its text first, then its marks in the order they were applied.
fn span(text: String, marks: &Object) -> Object {
    let mut out = Object::new();
    out.insert("text", Json::String(text));
    for (k, v) in marks.iter() {
        out.insert(k, v.clone());
    }
    out
}

/// Inline Markdown as spans: `**strong**` and `__strong__`, `*emphasis*` and `_emphasis_`,
/// `` `code` ``, and `[links](url)`, nested as far as they are written. A backslash escapes the
/// next ASCII punctuation. Anything else, block syntax included, stays literal text, and an
/// unclosed mark is literal too. Adjacent runs with the same marks are joined, and there is
/// always at least one span.
pub fn parse_inline(markdown: &str) -> Vec<Json> {
    let source: Vec<char> = markdown.chars().collect();
    let mut spans = Vec::new();
    parse_into(&source, &Object::new(), &mut spans);
    if spans.is_empty() {
        spans.push(span(String::new(), &Object::new()));
    }
    spans.into_iter().map(Json::Object).collect()
}

fn with(marks: &Object, key: &str, value: Json) -> Object {
    let mut out = marks.clone();
    out.insert(key, value);
    out
}

fn find(source: &[char], c: char, from: usize) -> Option<usize> {
    source
        .get(from..)?
        .iter()
        .position(|x| *x == c)
        .map(|i| i + from)
}

fn parse_into(source: &[char], marks: &Object, spans: &mut Vec<Object>) {
    let mut text = String::new();
    let flush = |text: &mut String, spans: &mut Vec<Object>| {
        if !text.is_empty() {
            push(spans, span(std::mem::take(text), marks));
        }
    };
    let mut index = 0;
    while index < source.len() {
        let c = source[index];
        if c == '\\'
            && let Some(next) = source.get(index + 1)
            && next.is_ascii_punctuation()
        {
            text.push(*next);
            index += 2;
            continue;
        }
        if c == '`'
            && let Some(end) = find(source, '`', index + 1)
            && end > index + 1
        {
            flush(&mut text, spans);
            let code: String = source[index + 1..end].iter().collect();
            push(spans, span(code, &with(marks, "code", Json::Bool(true))));
            index = end + 1;
            continue;
        }
        if c == '['
            && let Some(close) = closing_bracket(source, index)
            && source.get(close + 1) == Some(&'(')
            && let Some(end) = find(source, ')', close + 2)
        {
            let raw: String = source[close + 2..end].iter().collect();
            let url = js_trim(&raw);
            if !url.is_empty() && !url.chars().any(js_space) {
                flush(&mut text, spans);
                parse_into(
                    &source[index + 1..close],
                    &with(marks, "link", Json::from(url)),
                    spans,
                );
                index = end + 1;
                continue;
            }
        }
        if c == '*' || c == '_' {
            let double = source.get(index + 1) == Some(&c);
            let width = if double { 2 } else { 1 };
            if let Some(end) = closing_delimiter(source, index + width, c, width) {
                flush(&mut text, spans);
                let mark = if double { "strong" } else { "emphasis" };
                parse_into(
                    &source[index + width..end],
                    &with(marks, mark, Json::Bool(true)),
                    spans,
                );
                index = end + width;
                continue;
            }
        }
        text.push(c);
        index += 1;
    }
    flush(&mut text, spans);
}

fn starts_with(source: &[char], at: usize, c: char, width: usize) -> bool {
    (0..width).all(|i| source.get(at + i) == Some(&c))
}

/// Where a delimiter run of `width` `c`s closes, when its content is not empty and does not
/// start with space.
fn closing_delimiter(source: &[char], start: usize, c: char, width: usize) -> Option<usize> {
    if start >= source.len() || js_space(source[start]) {
        return None;
    }
    let mut index = start;
    while index < source.len() {
        if source[index] == '\\' {
            index += 2;
            continue;
        }
        if source[index] == '`'
            && let Some(end) = find(source, '`', index + 1)
        {
            index = end + 1;
            continue;
        }
        if starts_with(source, index, c, width)
            && index > start
            && !js_space(source[index - 1])
            // A single delimiter inside a double one belongs to the double one.
            && !(width == 1 && source.get(index + 1) == Some(&c))
        {
            return Some(index);
        }
        if width == 1
            && source[index] == c
            && source.get(index + 1) == Some(&c)
            && let Some(inner) = closing_delimiter(source, index + 2, c, 2)
        {
            index = inner + 2;
            continue;
        }
        index += 1;
    }
    None
}

fn closing_bracket(source: &[char], open: usize) -> Option<usize> {
    let mut depth = 0i64;
    let mut index = open;
    while index < source.len() {
        if source[index] == '\\' {
            index += 2;
            continue;
        }
        if source[index] == '[' {
            depth += 1;
        }
        if source[index] == ']' {
            depth -= 1;
            if depth == 0 {
                return Some(index);
            }
        }
        index += 1;
    }
    None
}

const MARKS: [&str; 4] = ["strong", "emphasis", "code", "link"];

fn push(spans: &mut Vec<Object>, next: Object) {
    if let Some(last) = spans.last_mut()
        && MARKS.iter().all(|m| last.get(m) == next.get(m))
    {
        let joined = format!(
            "{}{}",
            last.get("text").and_then(Json::as_str).unwrap_or_default(),
            next.get("text").and_then(Json::as_str).unwrap_or_default()
        );
        last.insert("text", Json::String(joined));
        return;
    }
    spans.push(next);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;

    fn spans(markdown: &str) -> String {
        Json::Array(parse_inline(markdown)).stringify()
    }

    #[test]
    fn parses_strong_emphasis_code_and_links() {
        assert_eq!(
            spans("A **bold** _and *nested* move_ with `x*y`, [**our** docs](https://x.dev)."),
            json::parse(
                r#"[{"text":"A "},{"text":"bold","strong":true},{"text":" "},{"text":"and nested move","emphasis":true},{"text":" with "},{"text":"x*y","code":true},{"text":", "},{"text":"our","link":"https://x.dev","strong":true},{"text":" docs","link":"https://x.dev"},{"text":"."}]"#
            )
            .unwrap()
            .stringify()
        );
    }

    #[test]
    fn keeps_unclosed_marks_escapes_and_block_syntax_literal() {
        assert_eq!(
            spans("2 * 3 = 6, \\*not\\*, # heading"),
            r#"[{"text":"2 * 3 = 6, *not*, # heading"}]"#
        );
        assert_eq!(spans(""), r#"[{"text":""}]"#);
        assert_eq!(spans("[a](b c)"), r#"[{"text":"[a](b c)"}]"#);
    }
}
