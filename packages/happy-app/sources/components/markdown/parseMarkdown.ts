import { parseMarkdownBlock } from "./parseMarkdownBlock"
import type { SessionOtaPreview } from '@/utils/sessionOtaPreviews';

export type MarkdownAlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export type MarkdownOptionRisk = 'safe' | 'warn';

export type MarkdownOptionItemMeta = {
    text: string;
    defaultChecked?: boolean;
    risk?: MarkdownOptionRisk;
    group?: string;
};

export type MarkdownBlock = { type: 'session-link'; link: import('@/utils/sessionLinks').SessionLink } | {
    type: 'text'
    content: MarkdownSpan[]
} | {
    type: 'header'
    level: 1 | 2 | 3 | 4 | 5 | 6
    content: MarkdownSpan[]
} | {
    type: 'blockquote'
    alert?: MarkdownAlertKind
    alertTitle?: MarkdownSpan[]
    blocks: MarkdownBlock[]
} | {
    type: 'list',
    items: { depth: number, spans: MarkdownSpan[] }[]
} | {
    type: 'numbered-list',
    items: { number: number, depth: number, spans: MarkdownSpan[] }[]
} | {
    type: 'code-block',
    language: string | null,
    content: string
} | {
    type: 'mermaid',
    content: string
} | {
    type: 'horizontal-rule'
} | {
    type: 'options',
    items: string[],
    mode?: 'single' | 'multi',
    confirmLabel?: string,
    itemMeta?: MarkdownOptionItemMeta[],
} | {
    type: 'table',
    headers: MarkdownSpan[][],
    rows: MarkdownSpan[][][]
} | {
    type: 'image',
    alt: string,
    url: string
} | {
    type: 'ota-preview',
    preview: SessionOtaPreview
}

export type MarkdownSpan = {
    styles: ('italic' | 'bold' | 'semibold' | 'code')[],
    text: string,
    url: string | null,
    math?: { tex: string; displayMode: boolean }
}

export function parseMarkdown(markdown: string) {
    return parseMarkdownBlock(markdown);
}

function sanitizeReadOnlyBlock(block: MarkdownBlock, options: { allowImages?: boolean }): MarkdownBlock {
    switch (block.type) {
        case 'text': case 'header': case 'list': case 'numbered-list': case 'code-block': case 'horizontal-rule': case 'table':
            return block;
        case 'blockquote':
            return { ...block, blocks: block.blocks.map(inner => sanitizeReadOnlyBlock(inner, options)) };
        case 'image': if (options.allowImages) return block; return { type: 'text', content: [{ text: `![${block.alt}](${block.url})`, styles: [], url: null }] };
        case 'mermaid': return { type: 'code-block', language: 'mermaid', content: block.content };
        case 'options': return { type: 'text', content: [{ text: block.items.join('\n'), styles: [], url: null }] };
        case 'ota-preview': return { type: 'code-block', language: null, content: JSON.stringify(block.preview, null, 2) };
        case 'session-link': return { type: 'code-block', language: null, content: JSON.stringify(block.link, null, 2) };
    }
}

/** External history is inert: keep formatting without network images or actionable Paws cards. */
export function parseReadOnlyMarkdown(markdown: string, options: {allowImages?: boolean} = {}): MarkdownBlock[] {
    return parseMarkdown(markdown).map(block => sanitizeReadOnlyBlock(block, options));
}
