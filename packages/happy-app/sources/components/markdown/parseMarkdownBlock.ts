import { parseSessionLink } from '@/utils/sessionLinks';
import type { MarkdownAlertKind, MarkdownBlock, MarkdownOptionItemMeta, MarkdownOptionRisk, MarkdownSpan } from "./parseMarkdown";
import { displayMathLines, readMath } from "./parseMarkdownMath";
import { parseMarkdownSpans } from "./parseMarkdownSpans";
import {
    isHappyOtaPreviewBlock,
    looksLikeOtaPreviewLegacyStart,
    parseOtaPreviewSection,
} from '@/utils/sessionOtaPreviews';

const OTA_BLOCK_CLOSE = '</happy-ota-preview>';
const BLOCKQUOTE_LINE = /^ {0,3}> ?([^\r]*)\r?$/;
// Accept marker-only alerts and optional titles separated from the marker by whitespace.
const ALERT_MARKER = /^ {0,3}\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+(.+?))?[ \t]*$/i;
const OPTIONS_OPEN_START = /^<options(?:\s+((?:"[^"]*"|'[^']*'|[^>"'])*))?>/i;
const OPTIONS_CLOSE_TAG = /<\/options>/i;
const OPTION_ITEM_TAG = /<option(?:\s+((?:"[^"]*"|'[^']*'|[^>"'])*))?>([\s\S]*?)<\/option>/gi;
const MAX_BLOCKQUOTE_DEPTH = 8;

function parseXmlTagAttributes(raw: string | undefined): Record<string, string | true> {
    const attrs: Record<string, string | true> = {};
    if (!raw) return attrs;
    // Support double-quoted, single-quoted, unquoted values (e.g. checked=false, risk=warn), and standalone boolean flags.
    const pattern = /([a-zA-Z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw)) !== null) {
        const key = match[1].toLowerCase();
        attrs[key] = match[2] ?? match[3] ?? match[4] ?? true;
    }
    return attrs;
}

function isTruthyTagAttr(value: string | true | undefined): boolean {
    if (value === true) return true;
    if (typeof value !== 'string') return false;
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'checked';
}

function parseOptionRisk(value: string | true | undefined): MarkdownOptionRisk | undefined {
    if (typeof value !== 'string') return undefined;
    const normalized = value.trim().toLowerCase();
    if (normalized === 'safe' || normalized === 'warn') return normalized;
    return undefined;
}

// Split a pipe-delimited table row into cells, stripping only the leading/trailing
// empty strings caused by outer pipes while preserving interior empty cells.
function splitTableRow(line: string): string[] {
    let cells: string[] = [];
    const separators = /\||\$+|\\[([]/g;
    let start = 0;
    let match: RegExpExecArray | null;
    while ((match = separators.exec(line))) {
        if (match[0] === '|') {
            cells.push(line.slice(start, match.index).trim());
            start = separators.lastIndex;
        } else {
            const formula = readMath(line, match.index, match[0]);
            if (formula) separators.lastIndex = match.index + formula.text.length;
        }
    }
    cells.push(line.slice(start).trim());
    if (cells.length > 0 && cells[0] === '') cells = cells.slice(1);
    if (cells.length > 0 && cells[cells.length - 1] === '') cells = cells.slice(0, -1);
    return cells;
}

function parseTable(lines: string[], startIndex: number): { table: MarkdownBlock | null; nextIndex: number } {
    let index = startIndex;
    const tableLines: string[] = [];

    // Collect consecutive lines that contain pipe characters, skipping blank lines
    // that LLMs often insert between table rows
    while (index < lines.length) {
        if (lines[index].includes('|')) {
            tableLines.push(lines[index]);
            index++;
        } else if (lines[index].trim() === '') {
            index++;
        } else {
            break;
        }
    }

    if (tableLines.length < 2) {
        return { table: null, nextIndex: startIndex };
    }

    // Validate that the second line is a separator containing dashes, which distinguishes tables from plain text
    const separatorLine = tableLines[1].trim();
    const isSeparator = /^[|\s\-:=]*$/.test(separatorLine) && separatorLine.includes('-');

    if (!isSeparator) {
        return { table: null, nextIndex: startIndex };
    }

    const headers = splitTableRow(tableLines[0])
        .map(cell => parseMarkdownSpans(cell, false));

    if (headers.length === 0) {
        return { table: null, nextIndex: startIndex };
    }

    // Extract data rows from remaining lines (skipping the separator line)
    const rows: MarkdownSpan[][][] = [];
    for (let i = 2; i < tableLines.length; i++) {
        const rowCells = splitTableRow(tableLines[i])
            .map(cell => parseMarkdownSpans(cell, false));
        if (rowCells.length > 0) {
            rows.push(rowCells);
        }
    }

    const table: MarkdownBlock = {
        type: 'table',
        headers,
        rows
    };

    return { table, nextIndex: index };
}

function isMarkdownBlockStart(lines: string[], index: number, depth: number): boolean {
    const line = lines[index];
    const trimmed = line.trim();

    if (trimmed.length === 0) {
        return true;
    }
    if (/^#{1,6} /.test(line)) {
        return true;
    }
    if (depth < MAX_BLOCKQUOTE_DEPTH && BLOCKQUOTE_LINE.test(line)) {
        return true;
    }
    if (trimmed.startsWith('```')) {
        return true;
    }
    if (trimmed === '---') {
        return true;
    }
    if (OPTIONS_OPEN_START.test(trimmed)) {
        return true;
    }
    if (isHappyOtaPreviewBlock(trimmed)) {
        return true;
    }
    if (trimmed === '<happy-session>') return true;
    if (looksLikeOtaPreviewLegacyStart(trimmed)) {
        return true;
    }
    if (/^!\[([^\]]*)\]\(([^)]+)\)$/.test(trimmed)) {
        return true;
    }
    if (/^(\d+)\.\s+/.test(trimmed)) {
        return true;
    }
    if (/^([-*+])\s+/.test(trimmed)) {
        return true;
    }
    if (trimmed.includes('|') && parseTable(lines, index).table) {
        return true;
    }

    return false;
}

export function parseMarkdownBlock(markdown: string, depth = 0): MarkdownBlock[] {
    const blocks: MarkdownBlock[] = [];
    const lines = markdown.split('\n');
    let index = 0;
    outer: while (index < lines.length) {
        const line = lines[index];
        index++;

        // Headers
        for (let i = 1; i <= 6; i++) {
            if (line.startsWith(`${'#'.repeat(i)} `)) {
                blocks.push({ type: 'header', level: i as 1 | 2 | 3 | 4 | 5 | 6, content: parseMarkdownSpans(line.slice(i + 1).trim(), true) });
                continue outer;
            }
        }

        // Blockquotes and GitHub-style alerts (> [!NOTE], > [!TIP], etc.)
        const quoteMatch = depth < MAX_BLOCKQUOTE_DEPTH ? BLOCKQUOTE_LINE.exec(line) : null;
        if (quoteMatch) {
            const innerLines = [quoteMatch[1]];
            while (index < lines.length) {
                const nextQuoteMatch = BLOCKQUOTE_LINE.exec(lines[index]);
                if (!nextQuoteMatch) break;
                innerLines.push(nextQuoteMatch[1]);
                index++;
            }
            const firstNonEmptyIndex = innerLines.findIndex(item => item.trim().length > 0);
            const alertMatch = firstNonEmptyIndex >= 0 ? ALERT_MARKER.exec(innerLines[firstNonEmptyIndex]) : null;
            const alert = alertMatch ? (alertMatch[1].toLowerCase() as MarkdownAlertKind) : undefined;
            const alertTitle = alertMatch?.[2]?.trim();
            const bodyLines = alert ? innerLines.slice(firstNonEmptyIndex + 1) : innerLines;
            const innerBlocks = parseMarkdownBlock(bodyLines.join('\n'), depth + 1);
            if (alert || innerBlocks.length > 0) {
                blocks.push(alert
                    ? { type: 'blockquote', alert, ...(alertTitle ? { alertTitle: parseMarkdownSpans(alertTitle, false) } : {}), blocks: innerBlocks }
                    : { type: 'blockquote', blocks: innerBlocks });
            }
            continue outer;
        }

        // Trim
        let trimmed = line.trim();

        // Code block
        if (trimmed.startsWith('```')) {
            const language = trimmed.slice(3).trim() || null;
            let content = [];
            while (index < lines.length) {
                const nextLine = lines[index];
                if (nextLine.trim() === '```') {
                    index++;
                    break;
                }
                content.push(nextLine);
                index++;
            }
            const contentString = content.join('\n');

            // Detect mermaid diagram language and route to appropriate block type
            if (language === 'mermaid') {
                blocks.push({ type: 'mermaid', content: contentString });
            } else {
                blocks.push({ type: 'code-block', language, content: contentString });
            }
            continue;
        }

        // Horizontal rule
        if (trimmed === '---') {
            blocks.push({ type: 'horizontal-rule' });
            continue;
        }

        // Options block (supports both legacy <options> and <options mode="multi" confirm="...">, single-line or multi-line)
        const optionsOpenMatch = OPTIONS_OPEN_START.exec(trimmed);
        if (optionsOpenMatch) {
            const openAttrs = parseXmlTagAttributes(optionsOpenMatch[1]);
            const isMulti = typeof openAttrs.mode === 'string' && openAttrs.mode.trim().toLowerCase() === 'multi';
            const rawConfirm = typeof openAttrs.confirm === 'string'
                ? openAttrs.confirm.trim()
                : typeof openAttrs.confirmlabel === 'string'
                    ? openAttrs.confirmlabel.trim()
                    : '';
            const items: string[] = [];
            const itemMeta: MarkdownOptionItemMeta[] = [];

            const extractOptionMatches = (sourceLine: string) => {
                const optionPattern = new RegExp(OPTION_ITEM_TAG.source, 'gi');
                let optionMatch: RegExpExecArray | null;
                while ((optionMatch = optionPattern.exec(sourceLine)) !== null) {
                    const itemAttrs = parseXmlTagAttributes(optionMatch[1]);
                    const text = optionMatch[2].trim();
                    if (!text) continue;
                    items.push(text);
                    if (isMulti) {
                        const defaultChecked = isTruthyTagAttr(itemAttrs.checked) || isTruthyTagAttr(itemAttrs.defaultchecked);
                        const risk = parseOptionRisk(itemAttrs.risk);
                        const group = typeof itemAttrs.group === 'string' && itemAttrs.group.trim()
                            ? itemAttrs.group.trim()
                            : undefined;
                        itemMeta.push({
                            text,
                            ...(defaultChecked ? { defaultChecked: true } : {}),
                            ...(risk ? { risk } : {}),
                            ...(group ? { group } : {}),
                        });
                    }
                }
            };

            const afterOpen = trimmed.slice(optionsOpenMatch[0].length);
            const openLineClose = OPTIONS_CLOSE_TAG.exec(afterOpen);
            if (openLineClose) {
                extractOptionMatches(afterOpen.slice(0, openLineClose.index));
            } else {
                if (afterOpen) {
                    extractOptionMatches(afterOpen);
                }
                while (index < lines.length) {
                    const nextLine = lines[index];
                    const closeMatch = OPTIONS_CLOSE_TAG.exec(nextLine);
                    if (closeMatch) {
                        extractOptionMatches(nextLine.slice(0, closeMatch.index));
                        index++;
                        break;
                    }
                    extractOptionMatches(nextLine);
                    index++;
                }
            }
            if (items.length > 0) {
                if (isMulti) {
                    blocks.push({
                        type: 'options',
                        items,
                        mode: 'multi',
                        ...(rawConfirm ? { confirmLabel: rawConfirm } : {}),
                        itemMeta,
                    });
                } else {
                    blocks.push({ type: 'options', items });
                }
            }
            continue;
        }

        // Happy OTA preview block
        if (isHappyOtaPreviewBlock(trimmed)) {
            const content: string[] = [];
            while (index < lines.length) {
                const nextLine = lines[index];
                if (nextLine.trim() === OTA_BLOCK_CLOSE) {
                    index++;
                    break;
                }
                content.push(nextLine);
                index++;
            }
            const preview = parseOtaPreviewSection(content.join('\n'));
            if (preview) {
                blocks.push({ type: 'ota-preview', preview });
            }
            continue;
        }

        if (trimmed === '<happy-session>') {
            const content: string[] = [];
            let closed = false;
            while (index < lines.length) {
                const next = lines[index++];
                if (next.trim() === '</happy-session>') { closed = true; break; }
                content.push(next);
            }
            const link = closed ? parseSessionLink(content.join('\n')) : null;
            if (link) blocks.push({ type: 'session-link', link });
            else blocks.push({ type: 'text', content: parseMarkdownSpans([line, ...content, ...(closed ? ['</happy-session>'] : [])].join('\n'), false) });
            continue;
        }

        // Legacy Happy OTA preview section
        if (looksLikeOtaPreviewLegacyStart(trimmed)) {
            const sectionLines = [line];
            let nextIndex = index;
            while (nextIndex < lines.length && lines[nextIndex].trim() !== '') {
                sectionLines.push(lines[nextIndex]);
                nextIndex++;
            }
            const preview = parseOtaPreviewSection(sectionLines.join('\n'), { source: 'legacy' });
            if (preview) {
                blocks.push({ type: 'ota-preview', preview });
                index = nextIndex;
                continue;
            }
        }

        // Image block
        const imageMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
        if (imageMatch) {
            blocks.push({ type: 'image', alt: imageMatch[1], url: imageMatch[2].trim() });
            continue;
        }

        // If it is a numbered list
        const numberedListMatch = trimmed.match(/^(\d+)\.\s+/);
        if (numberedListMatch) {
            const indent = line.length - line.trimStart().length;
            let allLines = [{ number: parseInt(numberedListMatch[1]), indent, content: trimmed.slice(numberedListMatch[0].length) }];
            while (index < lines.length) {
                const nextRaw = lines[index];
                const nextTrimmed = nextRaw.trim();
                const nextMatch = nextTrimmed.match(/^(\d+)\.\s+/);
                if (!nextMatch) break;
                const nextIndent = nextRaw.length - nextRaw.trimStart().length;
                allLines.push({ number: parseInt(nextMatch[1]), indent: nextIndent, content: nextTrimmed.slice(nextMatch[0].length) });
                index++;
            }
            const baseIndent = allLines[0].indent;
            blocks.push({ type: 'numbered-list', items: allLines.map((l) => ({ number: l.number, depth: Math.floor((l.indent - baseIndent) / 2), spans: parseMarkdownSpans(l.content, false) })) });
            continue;
        }

        // If it is a list
        const listMatch = trimmed.match(/^([-*+])\s+/);
        if (listMatch) {
            const indent = line.length - line.trimStart().length;
            let allLines = [{ indent, content: trimmed.slice(listMatch[0].length) }];
            while (index < lines.length) {
                const nextRaw = lines[index];
                const nextTrimmed = nextRaw.trim();
                const nextMatch = nextTrimmed.match(/^([-*+])\s+/);
                if (!nextMatch) break;
                const nextIndent = nextRaw.length - nextRaw.trimStart().length;
                allLines.push({ indent: nextIndent, content: nextTrimmed.slice(nextMatch[0].length) });
                index++;
            }
            const baseIndent = allLines[0].indent;
            blocks.push({ type: 'list', items: allLines.map((l) => ({ depth: Math.floor((l.indent - baseIndent) / 2), spans: parseMarkdownSpans(l.content, false) })) });
            continue;
        }

        // Check for table
        if (trimmed.includes('|') && !trimmed.startsWith('```')) {
            const { table, nextIndex } = parseTable(lines, index - 1);
            if (table) {
                blocks.push(table);
                index = nextIndex;
                continue outer;
            }
        }

        // Fallback
        if (trimmed.length > 0) {
            const start = index - 1;
            index = start + displayMathLines(lines, start);
            while (index < lines.length && !isMarkdownBlockStart(lines, index, depth)) {
                index += displayMathLines(lines, index);
            }
            blocks.push({ type: 'text', content: parseMarkdownSpans(lines.slice(start, index).join('\n'), false) });
        }
    }
    return blocks;
}
