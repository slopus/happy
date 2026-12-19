import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

// The TypeScript union is not identical to the roles accepted by the Android view manager.
const rn = dirname(createRequire(import.meta.url).resolve('react-native/package.json'));
const delegate = readFileSync(join(rn, 'ReactAndroid/src/main/java/com/facebook/react/uimanager/ReactAccessibilityDelegate.kt'), 'utf8');
const roles = new Set(delegate.match(/enum class AccessibilityRole\s*\{([^;]+);/)?.[1]
    .split(',').map(role => role.trim().toLowerCase()));

function unwrap(node: ts.Node): ts.Node {
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)
        || ts.isNonNullExpression(node)) return unwrap(node.expression);
    return node;
}

function literals(value: ts.Node): string[] {
    const node = unwrap(value);
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isJsxExpression(node)) return node.expression ? literals(node.expression) : [];
    if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
    return [];
}

it('keeps shared and Android sources compatible with the native AbortSignal and accessibilityRole', () => {
    expect(roles.has('list')).toBe(true);
    const root = fileURLToPath(new URL('../', import.meta.url));
    const files = ts.sys.readDirectory(root, ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'], [
        'trash/**', '**/*.web.*', '**/*.ios.*', '**/*.test.*', '**/*.spec.*', '**/*.d.ts',
    ], ['**/*']);
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        if (!/AbortSignal|accessibilityRole|listbox/.test(text)) continue;
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
        const report = (node: ts.Node, issue: string) => {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            violations.push(`${relative(root, file)}:${line + 1} ${issue}`);
        };
        function visit(node: ts.Node) {
            if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
                const key = ts.isPropertyAccessExpression(node) ? node.name.text : literals(node.argumentExpression)[0];
                if (key === 'timeout' && /(^|\.)AbortSignal$/.test(unwrap(node.expression).getText(source))) {
                    report(node, 'Use withRequestTimeout instead of AbortSignal.timeout');
                }
            }
            // The separate role prop silently ignores listbox. Avoid matching business data named role.
            if (ts.isJsxAttribute(node) && node.name.getText(source) === 'role' && node.initializer
                && literals(node.initializer).includes('listbox')) {
                report(node, 'Use a native list and reserve role="listbox" for Web');
            }
            if ((ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && node.initializer
                && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === 'accessibilityRole') {
                for (const role of literals(node.initializer)) {
                    if (!roles.has(role.toLowerCase())) report(node, `Unsupported Android accessibilityRole "${role}"`);
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(source);
    }
    expect(violations).toEqual([]);
});
