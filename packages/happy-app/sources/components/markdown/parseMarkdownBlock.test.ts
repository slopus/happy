import { describe, it, expect } from 'vitest';
import { parseMarkdown, parseReadOnlyMarkdown } from './parseMarkdown';

const spans = (text: string) => text ? [{ styles: [], text, url: null }] : [];

describe('parseMarkdownBlock - table parsing', () => {

    it('parses a standard table without blank lines', () => {
        const md = [
            '| A | B |',
            '|---|---|',
            '| 1 | 2 |',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0]).toEqual({
            type: 'table',
            headers: [spans('A'), spans('B')],
            rows: [[spans('1'), spans('2')]],
        });
    });

    it('parses a table with blank lines between rows (LLM output)', () => {
        const md = [
            '| A | B |',
            '',
            '|---|---|',
            '',
            '| 1 | 2 |',
            '',
            '| 3 | 4 |',
        ].join('\n');

        const blocks = parseMarkdown(md);
        // Should be recognized as a single table, not 4 separate text blocks
        const tableBlocks = blocks.filter(b => b.type === 'table');
        expect(tableBlocks).toHaveLength(1);
        expect(tableBlocks[0]).toEqual({
            type: 'table',
            headers: [spans('A'), spans('B')],
            rows: [[spans('1'), spans('2')], [spans('3'), spans('4')]],
        });
    });

    it('preserves empty interior cells (e.g. row header column)', () => {
        const md = [
            '| | Header1 | Header2 |',
            '|---|---|---|',
            '| Row1 | a | b |',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0]).toEqual({
            type: 'table',
            headers: [spans(''), spans('Header1'), spans('Header2')],
            rows: [[spans('Row1'), spans('a'), spans('b')]],
        });
    });

    it('handles blank lines and empty first cell combined', () => {
        const md = [
            '### Comparison',
            '',
            '| | Plan A | Plan B |',
            '',
            '|--|----|----|',
            '',
            '| Price | $10/mo | $20/mo |',
            '',
            '| Storage | 5 GB | 50 GB |',
            '',
            '| Support | Email only | 24/7 chat |',
        ].join('\n');

        const blocks = parseMarkdown(md);
        const tableBlocks = blocks.filter(b => b.type === 'table');
        expect(tableBlocks).toHaveLength(1);

        const table = tableBlocks[0];
        if (table.type !== 'table') throw new Error('not a table');

        // Empty first cell should be preserved
        expect(table.headers).toHaveLength(3);
        expect(table.headers[0]).toEqual([]);

        expect(table.rows).toHaveLength(3);
        expect(table.rows[0][0]).toEqual(spans('Price'));
    });

    it('stops table collection at non-blank, non-pipe lines', () => {
        const md = [
            '| A | B |',
            '|---|---|',
            '| 1 | 2 |',
            '',
            'Some text after the table',
        ].join('\n');

        const blocks = parseMarkdown(md);
        const tableBlocks = blocks.filter(b => b.type === 'table');
        const textBlocks = blocks.filter(b => b.type === 'text');

        expect(tableBlocks).toHaveLength(1);
        expect(textBlocks).toHaveLength(1);
    });

    it('parses tagged happy ota preview blocks into a dedicated markdown block', () => {
        const md = [
            '<happy-ota-preview>',
            'title: Settings preview ready',
            'channel: preview',
            'platform: android',
            'runtimeVersion: 21',
            'updateId: 37fdee5f-0417-b135-d7aa-248634dccd37',
            'manifestUrl: https://happy-app-ota-jacky.oss-cn-hangzhou.aliyuncs.com/manifests/android/21/preview/1751600000000.json',
            '</happy-ota-preview>',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].type).toBe('ota-preview');
        if (blocks[0].type !== 'ota-preview') throw new Error('not an ota preview block');
        expect(blocks[0].preview.title).toBe('Settings preview ready');
        expect(blocks[0].preview.channel).toBe('preview');
        expect(blocks[0].preview.stamp).toBe('1751600000000');
    });

    it('parses legacy ota preview field groups into a dedicated markdown block', () => {
        const md = [
            '• Channel: preview',
            '• Platform: android',
            '• runtimeVersion: 21',
            '• Update ID: 37fdee5f-0417-b135-d7aa-248634dccd37',
            '• Manifest: https://happy-app-ota-jacky.oss-cn-hangzhou.aliyuncs.com/manifests/android/21/preview/latest.json',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].type).toBe('ota-preview');
        if (blocks[0].type !== 'ota-preview') throw new Error('not an ota preview block');
        expect(blocks[0].preview.source).toBe('legacy');
        expect(blocks[0].preview.channel).toBe('preview');
        expect(blocks[0].preview.platform).toBe('android');
        expect(blocks[0].preview.manifestUrl).toContain('/preview/latest.json');
    });

    it('parses tagged happy finance chart blocks into a dedicated markdown block', () => {
        const md = [
            '<happy-finance-chart>',
            JSON.stringify({
                symbol: '000001.SS',
                name: '上证指数',
                market: 'Shanghai',
                currency: 'CNY',
                range: '1mo',
                interval: '1d',
                asOf: '2026-07-03T16:00:00.000Z',
                source: 'Yahoo Finance',
                latest: { date: '2026-07-03', close: 4043.64, change: 14.74, changePercent: 0.37 },
                points: [
                    { date: '2026-07-02', open: 4028.21, high: 4094.44, low: 4018.22, close: 4028.90, volume: 397100 },
                    { date: '2026-07-03', open: 4031.33, high: 4073.88, low: 4027.25, close: 4043.64, volume: 601100 },
                ],
            }, null, 2),
            '</happy-finance-chart>',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].type).toBe('finance-chart');
        if (blocks[0].type !== 'finance-chart') throw new Error('not a finance chart block');
        expect(blocks[0].chart.symbol).toBe('000001.SS');
        expect(blocks[0].chart.latest.close).toBe(4043.64);
    });

    it('converts <br> tags in table cells into newlines while keeping inline code literal', () => {
        const md = [
            '| 方案 | 商家 | 价格 | 代码 |',
            '| --- | --- | --- | --- |',
            '| A | Vultr ($3.5/月) <br>DigitalOcean ($4/月) | $49.99 / 年<br> (约 $4.17/月) | `<br>` |',
            '| B | **一<br/>二**<BR />三 | https://a.test<br>https://b.test | ok |',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toHaveLength(1);
        const table = blocks[0];
        if (table.type !== 'table') throw new Error('expected table');

        expect(table.rows[0][1]).toEqual(spans('Vultr ($3.5/月)\nDigitalOcean ($4/月)'));
        expect(table.rows[0][2]).toEqual(spans('$49.99 / 年\n(约 $4.17/月)'));
        expect(table.rows[0][3]).toEqual([{ styles: ['code'], text: '<br>', url: null }]);
        expect(table.rows[1][1]).toEqual([
            { styles: ['bold'], text: '一\n二', url: null },
            { styles: [], text: '\n三', url: null },
        ]);
        expect(table.rows[1][2]).toEqual([
            { styles: [], text: 'https://a.test', url: 'https://a.test' },
            { styles: [], text: '\n', url: null },
            { styles: [], text: 'https://b.test', url: 'https://b.test' },
        ]);
    });

    it('collapses <br> followed by a source newline to one break while keeping <br><br>', () => {
        expect(parseMarkdown('Line 1<br>\nLine 2')).toEqual([
            { type: 'text', content: spans('Line 1\nLine 2') },
        ]);
        expect(parseMarkdown('Line 1<br>\r\nLine 2')).toEqual([
            { type: 'text', content: spans('Line 1\nLine 2') },
        ]);
        expect(parseMarkdown('Line 1<br><br>Line 2')).toEqual([
            { type: 'text', content: spans('Line 1\n\nLine 2') },
        ]);
    });

    it('converts <br> inside link labels while leaving non-<br> HTML tags untouched', () => {
        expect(parseMarkdown('[Line 1<br>Line 2](https://example.com) and <b>bold</b> <break>')).toEqual([
            {
                type: 'text',
                content: [
                    { styles: [], text: 'Line 1\nLine 2', url: 'https://example.com' },
                    { styles: [], text: ' and <b>bold</b> <break>', url: null },
                ],
            },
        ]);
    });
});

describe('parseMarkdownBlock - blockquotes and GitHub alerts', () => {
    it('parses ordinary blockquotes including nested quotes and preceding text separation', () => {
        const md = [
            'Intro paragraph',
            '> Quoted line 1',
            '> Quoted line 2',
            '> > Nested quote',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toEqual([
            { type: 'text', content: spans('Intro paragraph') },
            {
                type: 'blockquote',
                blocks: [
                    { type: 'text', content: spans('Quoted line 1\nQuoted line 2') },
                    {
                        type: 'blockquote',
                        blocks: [{ type: 'text', content: spans('Nested quote') }],
                    },
                ],
            },
        ]);
    });

    it.each([
        ['[!note]', 'note'],
        ['[!NOTE]', 'note'],
        ['[!tip]', 'tip'],
        ['[!IMPORTANT]', 'important'],
        ['[!Warning]', 'warning'],
        ['[!CAUTION]', 'caution'],
    ] as const)('parses case-insensitive %s GitHub alert callout', (marker, kind) => {
        const md = [
            `> ${marker}`,
            '> 第一行 **加粗** 说明。',
            '> 第二行补充。',
        ].join('\n');

        const blocks = parseMarkdown(md);
        expect(blocks).toEqual([
            {
                type: 'blockquote',
                alert: kind,
                blocks: [
                    {
                        type: 'text',
                        content: [
                            { styles: [], text: '第一行 ', url: null },
                            { styles: ['bold'], text: '加粗', url: null },
                            { styles: [], text: ' 说明。\n第二行补充。', url: null },
                        ],
                    },
                ],
            },
        ]);
    });

    it('keeps nested headings and paragraphs after a marker-only line', () => {
        const md = [
            '> [!WARNING]',
            '>',
            '> ### A heading',
            '>',
            '> And a paragraph.',
        ].join('\n');

        expect(parseMarkdown(md)).toEqual([
            {
                type: 'blockquote',
                alert: 'warning',
                blocks: [
                    { type: 'header', level: 3, content: spans('A heading') },
                    { type: 'text', content: spans('And a paragraph.') },
                ],
            },
        ]);
    });

    it.each([
        ['note', 'note'],
        ['TIP', 'tip'],
        ['Important', 'important'],
        ['warning', 'warning'],
        ['CAUTION', 'caution'],
    ] as const)('parses a custom title after the %s marker without leaking it into the body', (marker, kind) => {
        expect(parseMarkdown(`> [!${marker}] 买双 ISP 唯一要避的坑\r\n> 正文说明。`)).toEqual([
            {
                type: 'blockquote',
                alert: kind,
                alertTitle: spans('买双 ISP 唯一要避的坑'),
                blocks: [{ type: 'text', content: spans('正文说明。') }],
            },
        ]);
    });

    it('preserves formatted titles and keeps following Markdown blocks inside the callout', () => {
        const [quote] = parseReadOnlyMarkdown('> [!warning]\t检查 `IP` 与 [说明](https://example.com)  \n>\n> - 保留 **独享**\n> - 固定地址');
        expect(quote).toMatchObject({
            type: 'blockquote',
            alert: 'warning',
            alertTitle: [
                { text: '检查 ', styles: [], url: null },
                { text: 'IP', styles: ['code'], url: null },
                { text: ' 与 ', styles: [], url: null },
                { text: '说明', styles: [], url: 'https://example.com' },
            ],
            blocks: [{ type: 'list', items: [
                { depth: 0, spans: [{ text: '保留 ', styles: [], url: null }, { text: '独享', styles: ['bold'], url: null }] },
                { depth: 0, spans: spans('固定地址') },
            ] }],
        });
        expect(parseMarkdown('> [!warning]   ')).toEqual([
            { type: 'blockquote', alert: 'warning', blocks: [] },
        ]);
    });

    it('keeps unknown, joined, and non-leading markers as literal quoted text', () => {
        const [unknown] = parseMarkdown('> [!unknown] A title');
        expect(unknown).not.toHaveProperty('alert');
        expect(JSON.stringify(unknown)).toContain('[!unknown]');
        const [nonLeading] = parseMarkdown('> Ordinary quote\n> [!WARNING] A title');
        expect(nonLeading).not.toHaveProperty('alert');
        expect(JSON.stringify(nonLeading)).toContain('[!WARNING]');
        expect(parseMarkdown('> [!TIP]**joined**')).toEqual([
            {
                type: 'blockquote',
                blocks: [
                    {
                        type: 'text',
                        content: [
                            { styles: [], text: '[!TIP]', url: null },
                            { styles: ['bold'], text: 'joined', url: null },
                        ],
                    },
                ],
            },
        ]);
    });

    it('recursively sanitizes nested blocks inside blockquotes for read-only markdown', () => {
        const md = [
            '> [!note]',
            '> > ![tracker](https://tracking.example/pixel.png)',
            '>',
            '> <options>',
            '> <option>Click me</option>',
            '> </options>',
        ].join('\n');

        const blocks = parseReadOnlyMarkdown(md);
        expect(blocks).toHaveLength(1);
        const quote = blocks[0];
        if (quote.type !== 'blockquote') throw new Error('expected blockquote');
        expect(quote.alert).toBe('note');
        const nested = quote.blocks[0];
        if (nested?.type !== 'blockquote') throw new Error('expected nested blockquote');
        expect(nested.blocks).toEqual([
            { type: 'text', content: spans('![tracker](https://tracking.example/pixel.png)') },
        ]);
        expect(quote.blocks[1]?.type).toBe('text');

        const allowed = parseReadOnlyMarkdown('> > ![diagram](diagram.svg)', { allowImages: true });
        expect(allowed).toEqual([
            {
                type: 'blockquote',
                blocks: [
                    {
                        type: 'blockquote',
                        blocks: [{ type: 'image', alt: 'diagram', url: 'diagram.svg' }],
                    },
                ],
            },
        ]);
    });

    it('handles CRLF alerts, marker-only alerts, empty quotes, separation, and nesting depth cap', () => {
        expect(parseMarkdown('> [!note]\r\n> CRLF line\r\n')).toEqual([
            {
                type: 'blockquote',
                alert: 'note',
                blocks: [{ type: 'text', content: spans('CRLF line') }],
            },
        ]);

        expect(parseMarkdown('> [!NOTE]')).toEqual([
            { type: 'blockquote', alert: 'note', blocks: [] },
        ]);

        expect(parseMarkdown('>')).toEqual([]);

        expect(parseMarkdown('> First quote\n\n> Second quote')).toEqual([
            { type: 'blockquote', blocks: [{ type: 'text', content: spans('First quote') }] },
            { type: 'blockquote', blocks: [{ type: 'text', content: spans('Second quote') }] },
        ]);

        // Non-quoted line ends the quote rather than lazily continuing it.
        expect(parseMarkdown('> Quoted\nNot quoted')).toEqual([
            { type: 'blockquote', blocks: [{ type: 'text', content: spans('Quoted') }] },
            { type: 'text', content: spans('Not quoted') },
        ]);

        // Depth cap prevents unbounded recursion; level 9 remains plain text.
        const deep = parseMarkdown(`${'> '.repeat(9)}deep`);
        let cursor = deep[0];
        let depth = 0;
        while (cursor?.type === 'blockquote') {
            depth += 1;
            cursor = cursor.blocks[0];
        }
        expect(depth).toBe(8);
        expect(cursor).toEqual({ type: 'text', content: spans('> deep') });
    });
});
