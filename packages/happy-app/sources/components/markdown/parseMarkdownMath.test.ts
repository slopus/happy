import { describe, expect, it } from 'vitest';
import { parseMarkdown, parseReadOnlyMarkdown } from './parseMarkdown';
import { parseMarkdownSpans } from './parseMarkdownSpans';

describe('Markdown math', () => {
    it('recognizes variables, conditional probabilities, percentages and emphasized numbers inside lists', () => {
        const [list] = parseMarkdown(String.raw`- 理论 $H$：$P(H \mid \neg O) = 90.8\%$（原为 **$99\%$**）。`);
        if (list.type !== 'list') throw new Error('Expected a list');
        expect(list.items[0].spans.filter(span => span.math)).toEqual([
            { text: '$H$', styles: [], url: null, math: { tex: 'H', displayMode: false } },
            { text: '$P(H \\mid \\neg O) = 90.8\\%$', styles: [], url: null, math: { tex: 'P(H \\mid \\neg O) = 90.8\\%', displayMode: false } },
            { text: '$99\\%$', styles: ['bold'], url: null, math: { tex: '99\\%', displayMode: false } },
        ]);
    });

    it('keeps TeX syntax intact before interpreting brackets, emphasis or list markers', () => {
        const [block] = parseReadOnlyMarkdown('结果\n$$\na*b + [x](y)\n- c\n$$\n继续');
        if (block.type !== 'text') throw new Error('Expected text');
        expect(block.content.map(span => span.math ?? span.text)).toEqual([
            '结果\n', { tex: 'a*b + [x](y)\n- c', displayMode: true }, '\n继续',
        ]);
    });

    it('supports paired backslashes and escaped dollars in formulas', () => {
        const spans = parseMarkdownSpans(String.raw`\(x_i\) 和 \[\frac{1}{2}\] 及 $\text{\$5}$`, false);
        expect(spans.filter(span => span.math).map(span => span.math)).toEqual([
            { tex: 'x_i', displayMode: false },
            { tex: '\\frac{1}{2}', displayMode: true },
            { tex: '\\text{\\$5}', displayMode: false },
        ]);
    });

    it.each([
        '价格 $5、$10 和 $20.50', 'USD $5-$10', 'echo $HOME:$PATH', 'USD $5 and $10',
        String.raw`\$x\$ 和 \\(y\\)`, '流式 $x +', '$$x + y$', '空 $$', 'x $ y $ z',
    ])('preserves literal text %s', text => {
        expect(parseMarkdownSpans(text, false)).toEqual([{ styles: [], text, url: null }]);
    });

    it('does not eat a later formula or the next block after a missing delimiter', () => {
        const blocks = parseMarkdown('价格 $5，计算 $x+1$\n$$\n\n- 后文');
        expect(blocks[0]).toMatchObject({ type: 'text', content: [
            { text: '价格 $5，计算 ' }, { math: { tex: 'x+1' } }, { text: '\n$$' },
        ] });
        expect(blocks[1].type).toBe('list');
    });

    it('does not absorb a question card between unpaired display markers', () => {
        const blocks = parseMarkdown('$$\n<options>\n<option>继续</option>\n</options>\n$$');
        expect(blocks.map(block => block.type)).toEqual(['text', 'options', 'text']);
    });

    it('leaves inline and fenced code, markdown links and bare URLs alone', () => {
        const [text, code] = parseMarkdown('`$x$` [$y$](https://example.com/$z$) https://example.com/$w$\n```tex\n$$x$$\n```');
        if (text.type !== 'text') throw new Error('Expected text');
        expect(text.content.filter(span => span.math)).toHaveLength(0);
        expect(text.content[0]).toMatchObject({ styles: ['code'], text: '$x$' });
        expect(text.content[2].url).toBe('https://example.com/$z$');
        expect(text.content[4].url).toBe('https://example.com/$w$');
        expect(code).toEqual({ type: 'code-block', language: 'tex', content: '$$x$$' });
    });

    it('keeps conditional probability bars inside their table cell', () => {
        const [table] = parseMarkdown('| 条件 | 结果 |\n|---|---|\n| $P(A|B)$ | $0.5$ |');
        if (table.type !== 'table') throw new Error('Expected table');
        expect(table.rows[0].map(cell => cell[0].math?.tex)).toEqual(['P(A|B)', '0.5']);
    });
});
