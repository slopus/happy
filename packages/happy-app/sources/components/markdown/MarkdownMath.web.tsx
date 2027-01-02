import * as React from 'react';
import type { MarkdownMathProps } from './MarkdownMath';

const displayStyle: React.CSSProperties = { display: 'block', maxWidth: '100%', overflowX: 'auto', paddingBlock: '0.35em' };
const inlineStyle: React.CSSProperties = { display: 'inline-block', maxWidth: '100%', overflowX: 'auto', verticalAlign: 'middle' };

function createRenderer(katex: typeof import('katex').default) {
    return function Formula({ source, tex, displayMode }: MarkdownMathProps) {
        let markup: string;
        try {
            // Native MathML inherits the message color and needs no remote fonts or CSS.
            markup = katex.renderToString(tex, {
                displayMode,
                output: 'mathml',
                strict: 'ignore',
                throwOnError: true,
                // Reject links, images and HTML extensions, including in read-only history.
                trust: () => { throw new Error('Untrusted TeX command'); },
                maxExpand: 500,
                maxSize: 10,
            });
        } catch {
            return <>{source}</>;
        }

        return (
            <span style={displayMode ? displayStyle : inlineStyle}>
                <span
                    style={{ display: 'block', width: 'max-content', minWidth: '100%', lineHeight: 'normal' }}
                    dangerouslySetInnerHTML={{ __html: markup }}
                />
            </span>
        );
    };
}

const TypesetMath = React.lazy(() => import('katex').then(
    module => ({ default: createRenderer(module.default) }),
    () => ({ default: ({ source }: MarkdownMathProps) => <>{source}</> }),
));

export default React.memo(function MarkdownMath(props: MarkdownMathProps) {
    return (
        <React.Suspense fallback={props.source}>
            <TypesetMath {...props} />
        </React.Suspense>
    );
});
