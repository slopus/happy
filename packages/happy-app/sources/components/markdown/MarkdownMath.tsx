import * as React from 'react';
import type { MarkdownSpan } from './parseMarkdown';

export type MarkdownMathProps = NonNullable<MarkdownSpan['math']> & { source: string };

// No DOM or KaTeX dependency in the native bundle.
export default function MarkdownMath({ source }: MarkdownMathProps) {
    return <>{source}</>;
}
