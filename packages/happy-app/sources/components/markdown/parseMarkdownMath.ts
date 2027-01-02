import type { MarkdownSpan } from './parseMarkdown';

const closingDelimiter: Record<string, string> = { '$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]' };
const maxFormulaLength = 8192;

// Keep the delimited source for native text, copy, and incomplete/invalid TeX.
export function readMath(source: string, start: number, open: string): MarkdownSpan | null {
    const close = closingDelimiter[open];
    if (!close) return null;
    let slashes = 0;
    while (source[start - slashes - 1] === '\\') slashes++;
    if (slashes % 2) return null;

    const displayMode = open === '$$' || open === '\\[';
    const body = start + open.length;
    if (open === '$' && /[\s$]/.test(source[body] ?? '')) return null;
    for (let i = body; i < source.length && i - body <= maxFormulaLength; i++) {
        if (source[i] === '`' || (!displayMode && source[i] === '\n')) return null;
        if (source.startsWith(close, i)) {
            const end = i + close.length;
            // Don't pair a price or a shell variable with the start of another.
            if (open === '$' && (/\s/.test(source[i - 1]) || /[\w$]/.test(source[end] ?? ''))) return null;
            const tex = source.slice(body, i).trim();
            if (!tex) return null;
            return { text: source.slice(start, end), styles: [], url: null, math: { tex, displayMode } };
        }
        if (source[i] === '\\') i++;
    }
    return null;
}

// A display equation can span lines that look like Markdown list items.
// Bound lookahead and never swallow another fenced block while streaming.
export function displayMathLines(lines: string[], index: number): number {
    const first = lines[index].trimStart();
    const open = first.slice(0, 2);
    if (open !== '$$' && open !== '\\[') return 1;
    const close = closingDelimiter[open];
    if (first.includes(close, 2)) return 1;
    let length = first.length;
    for (let i = index + 1; i < lines.length && length <= maxFormulaLength; i++) {
        const line = lines[i];
        const trimmed = line.trimStart();
        if (!trimmed || trimmed.startsWith('```') || /^<(?:options|happy-)/i.test(trimmed)) break;
        length += line.length + 1;
        if (line.includes(close)) {
            return readMath(lines.slice(index, i + 1).join('\n').trimStart(), 0, open) ? i - index + 1 : 1;
        }
    }
    return 1;
}
