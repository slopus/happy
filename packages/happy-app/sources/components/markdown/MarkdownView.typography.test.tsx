import * as React from 'react';
import { act } from 'react';
import { Modal } from '@/modal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const navigation = vi.hoisted(() => ({ push: vi.fn(), navigate: vi.fn() }));
const unistylesState = vi.hoisted(() => ({ themeOverride: null as Record<string, unknown> | null }));

vi.mock('react-native', () => ({
    Image: 'Image',
    Platform: {
        OS: 'web',
        select: (spec: Record<string, unknown>) => spec.web ?? spec.default,
    },
    Pressable: 'Pressable',
    TextInput: 'TextInput',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('../HorizontalScrollView', () => ({ HorizontalScrollView: 'HorizontalScrollView' }));
vi.mock('react-native-gesture-handler', () => ({
    Gesture: {
        LongPress: () => {
            const gesture = {
                minDuration: () => gesture,
                onStart: () => gesture,
                runOnJS: () => gesture,
            };
            return gesture;
        },
    },
    GestureDetector: 'GestureDetector',
}));
vi.mock('react-native-unistyles', () => {
    const makeThemeProxy = (path = 'theme'): any => new Proxy({}, {
        get: (_target, property) => {
            if (property === 'toString') return () => '#000000';
            const key = String(property);
            const nextPath = `${path}.${key}`;
            if (['surface', 'surfaceHigh', 'surfacePressed', 'surfaceSelected', 'blockquoteBorder', 'border', 'title', 'text', 'textSecondary', 'accent', 'success', 'divider'].includes(key)) {
                return nextPath;
            }
            return makeThemeProxy(nextPath);
        },
    });
    const nestedTheme = makeThemeProxy('theme');
    return {
        StyleSheet: {
            create: (factory: (theme: object) => object) => factory({ colors: nestedTheme }),
        },
        useUnistyles: () => ({ theme: unistylesState.themeOverride ?? { colors: nestedTheme } }),
    };
});
vi.mock('../StyledText', () => ({ Text: 'Text' }));
vi.mock('../SimpleSyntaxHighlighter', () => ({ SimpleSyntaxHighlighter: 'SimpleSyntaxHighlighter' }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/sync/storage', () => ({ useLocalSetting: () => false }));
vi.mock('@/sync/persistence', () => ({ storeTempText: vi.fn() }));
vi.mock('@/sync/imageViewer', () => ({ imageViewer: { open: vi.fn() } }));
vi.mock('@/components/OtaPreviewCard', () => ({ OtaPreviewCard: 'OtaPreviewCard' }));
vi.mock('@/components/IndependentSessionCard', () => ({ IndependentSessionCard: 'IndependentSessionCard' }));
vi.mock('expo-router', () => ({ useRouter: () => navigation }));
vi.mock('@/hooks/useDesktopFileWorkspaceAvailable', () => ({ useDesktopFileWorkspaceAvailable: () => true }));
vi.mock('expo-web-browser', () => ({}));
vi.mock('./MarkdownMath', () => import('./MarkdownMath.web'));
vi.mock('./MermaidRenderer', () => ({ MermaidRenderer: 'MermaidRenderer' }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('./linkUtils', () => ({ isHttpMarkdownLink: (url: string) => url.startsWith('http') }));
vi.mock('@/utils/openExternalUrl', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('./CodeBlockCopyButton', () => ({ CodeBlockCopyButton: 'CodeBlockCopyButton' }));

import { WEB_DEFAULT_FONT_FAMILY } from '@/constants/Typography';
import Color from 'color';
import { appThemes } from '@/themePacks';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { MarkdownView } from './MarkdownView';
import { FileWorkspaceContext } from '@/components/fileWorkspace/context';
import { FileWorkspaceController } from '@/components/fileWorkspace/controller';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { decodeFilePath } from '@/utils/filePathEncoding';
import { extractOptionGroupsFromMarkdown } from '@/sync/stewardTurn';

const MARKDOWN = [
    '# Heading',
    '',
    'Body [link](https://example.com) with **bold**, *italic*, and `code`.',
    '',
    '- Item',
    '',
    '```typescript',
    'const answer = 1',
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    'A --> B',
    '```',
    '',
    '<options>',
    '<option>Choice</option>',
    '</options>',
    '',
    '| Column |',
    '|---|',
    '| Value |',
].join('\n');

const CJK_TABLE_MARKDOWN = [
    '| 你想表达的内容 | 图类型 |',
    '| --- | --- |',
    '| 数据从哪来、怎么处理、去哪 | architecture 架构图 |',
].join('\n');

const QUESTION_MARKDOWN = '由谁决定？\n\n<options>\n<option>AI 提议</option>\n<option>我选择</option>\n</options>';

function flattenStyle(style: unknown): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const visit = (value: unknown) => {
        if (Array.isArray(value)) {
            value.forEach(visit);
        } else if (value && typeof value === 'object') {
            Object.assign(result, value);
        }
    };
    visit(style);
    return result;
}

function textNode(renderer: any, text: string) {
    return renderer.root.findAllByType('Text')
        .find((node: any) => node.props.children === text);
}

describe('MarkdownView typography scope', () => {
    let renderer: any;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        unistylesState.themeOverride = null;
        vi.clearAllMocks();
    });

    afterEach(() => {
        unistylesState.themeOverride = null;
        act(() => renderer?.unmount());
        renderer = undefined;
    });

    it('typesets probabilities and a display equation with Chinese underbraces in chat history', async () => {
        const equation = String.raw`$$\frac{P(H \land \neg A \mid \neg O)}{P(\neg H \land A \mid \neg O)} \;=\; \underbrace{\frac{\text{Odds}(H)}{\text{Odds}(A)}}_{\text{先验赔率比}} \;\times\; \underbrace{\frac{P(\neg O \mid H \land \neg A)}{P(\neg O \mid \neg H \land A)}}_{\text{异常解释力（似然比）}}$$`;
        const markdown = ['- 核心理论 $H$：$P(H \\mid \\neg O) = 90.8\\%$', '', equation].join('\n');
        await act(async () => {
            renderer = TestRenderer.create(<MarkdownView markdown={markdown} typography="chatMono" readOnly />);
        });
        await act(async () => { await vi.dynamicImportSettled(); });
        const math = renderer.root.findAllByType('span').filter((node: any) => node.props.dangerouslySetInnerHTML);
        expect(math).toHaveLength(3);
        expect(math[0].props.dangerouslySetInnerHTML.__html).toContain('<mi>H</mi>');
        expect(math[1].props.dangerouslySetInnerHTML.__html).toContain('<mn>90.8</mn>');
        const display = math[2].props.dangerouslySetInnerHTML.__html;
        expect(display).toContain('display="block"');
        expect(display.match(/<mfrac>/g)).toHaveLength(3);
        expect(display.match(/<munder><munder>/g)).toHaveLength(2);
        expect(display).toContain('<mtext>先验赔率比</mtext>');
        expect(display).toContain('<mtext>异常解释力（似然比）</mtext>');
        expect(math[2].parent.props.style).toMatchObject({ maxWidth: '100%', overflowX: 'auto' });
    });

    it('preserves invalid and untrusted TeX as text and still renders the next equation', async () => {
        const invalid = [String.raw`$\frac{1}$`, String.raw`$\href{https://example.com}{x}$`,
            String.raw`$\includegraphics{https://example.com/x.png}$`, String.raw`$\htmlClass{test}{x}$`];
        await act(async () => {
            renderer = TestRenderer.create(<MarkdownView markdown={[...invalid, '$y$'].join(' ')} readOnly />);
        });
        await act(async () => { await vi.dynamicImportSettled(); });
        const math = renderer.root.findAllByType('span').filter((node: any) => node.props.dangerouslySetInnerHTML);
        expect(math).toHaveLength(1);
        expect(math[0].props.dangerouslySetInnerHTML.__html).toContain('<mi>y</mi>');
        const output = JSON.stringify(renderer.toJSON());
        for (const source of invalid) expect(output).toContain(JSON.stringify(source));
    });

    it('applies Maple Mono across chat prose, emphasis, links, lists, and code paths', () => {
        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown={MARKDOWN} typography="chatMono" />);
        });

        expect(flattenStyle(textNode(renderer, 'Heading')!.props.style)).toMatchObject({
            fontFamily: 'MapleMonoNL-SemiBold',
            fontWeight: 'normal',
        });
        expect(flattenStyle(textNode(renderer, 'Body ')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(flattenStyle(textNode(renderer, 'link')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(flattenStyle(textNode(renderer, 'bold')!.props.style).fontFamily).toBe('MapleMonoNL-SemiBold');
        expect(flattenStyle(textNode(renderer, 'italic')!.props.style).fontFamily).toBe('MapleMonoNL-Italic');
        expect(flattenStyle(textNode(renderer, 'italic')!.props.style).fontStyle).toBe('normal');
        expect(flattenStyle(textNode(renderer, 'code')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(flattenStyle(textNode(renderer, 'Item')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(flattenStyle(textNode(renderer, 'Choice')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(flattenStyle(textNode(renderer, 'Column')!.props.style).fontFamily).toBe('MapleMonoNL-SemiBold');
        expect(flattenStyle(textNode(renderer, 'Value')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
        expect(renderer.root.findByType('SimpleSyntaxHighlighter').props.typography).toBe('chatMono');
        expect(renderer.root.findByType('CodeBlockCopyButton').props.typography).toBe('chatMono');
        expect(renderer.root.findByType('MermaidRenderer').props.typography).toBe('chatMono');
    });

    it('preserves the existing sans-serif prose outside chat', () => {
        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown="Body with `code`." />);
        });

        expect(flattenStyle(textNode(renderer, 'Body with ')!.props.style).fontFamily).toBe(WEB_DEFAULT_FONT_FAMILY);
        expect(flattenStyle(textNode(renderer, 'code')!.props.style).fontFamily).toBe('MapleMonoNL-Regular');
    });

    it('uses the measured message width for a fitting CJK table', () => {
        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown={CJK_TABLE_MARKDOWN} />);
        });

        const scroll = renderer.root.findByProps({ testID: 'markdown-table-scroll' });
        act(() => {
            scroll.props.onLayout({ nativeEvent: { layout: { width: 600 } } });
        });

        expect(scroll.children[0].props.style).toMatchObject({ width: 600 });
    });

    it('requires explicit send and sends only the chosen option once', async () => {
        let resolveSend!: () => void;
        const onOptionPress = vi.fn(() => new Promise<void>(resolve => { resolveSend = resolve; }));
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} onOptionPress={onOptionPress} />); });
        expect(renderer.root.findByProps({ testID: 'question-send' }).props.disabled).toBe(true);
        act(() => { renderer.root.findByProps({ testID: 'question-option-1' }).props.onPress(); });
        expect(onOptionPress).not.toHaveBeenCalled();
        const send = renderer.root.findByProps({ testID: 'question-send' }).props.onPress;
        act(() => { send(); send(); });
        expect(onOptionPress).toHaveBeenCalledExactlyOnceWith({ title: '我选择' });
        expect(renderer.root.findByProps({ testID: 'question-send' }).props.disabled).toBe(true);
        await act(async () => { resolveSend(); });
        expect(renderer.root.findAllByProps({ testID: 'markdown-question-card' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'question-option-0' })).toHaveLength(0);
    });

    it('distinguishes a lost ACK from rejection and keeps the selected answer', async () => {
        const onOptionPress = vi.fn().mockRejectedValueOnce({ deliveryUncertain: true });
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} onOptionPress={onOptionPress} />); });
        act(() => { renderer.root.findByProps({ testID: 'question-option-0' }).props.onPress(); });
        await act(async () => { renderer.root.findByProps({ testID: 'question-send' }).props.onPress(); });
        expect(Modal.alert).toHaveBeenCalledWith('agentInput.asyncQuestion.uncertain', 'agentInput.asyncQuestion.uncertainHint');
        expect(renderer.root.findByProps({ testID: 'question-option-0' }).props.accessibilityState.selected).toBe(true);
        expect(renderer.root.findAllByProps({ testID: 'question-response-status' })).toHaveLength(0);
    });

    it('keeps a custom draft after failure and retries the trimmed reply', async () => {
        const onOptionPress = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} onOptionPress={onOptionPress} />); });
        act(() => { renderer.root.findByProps({ testID: 'question-option-0' }).props.onPress(); });
        act(() => { renderer.root.findByProps({ testID: 'question-custom-input' }).props.onChangeText('  自行决定  '); });
        expect(renderer.root.findByProps({ testID: 'question-option-0' }).props.accessibilityState.selected).toBe(false);
        await act(async () => { renderer.root.findByProps({ testID: 'question-send' }).props.onPress(); });
        expect(renderer.root.findByProps({ testID: 'question-custom-input' }).props.value).toBe('  自行决定  ');
        await act(async () => { renderer.root.findByProps({ testID: 'question-send' }).props.onPress(); });
        expect(onOptionPress).toHaveBeenNthCalledWith(2, { title: '自行决定' });
    });

    it('uses current semantic theme surfaces for normal, hover, and selection', () => {
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} onOptionPress={vi.fn()} />); });
        const option = () => renderer.root.findByProps({ testID: 'question-option-0' });
        expect(flattenStyle(option().props.style({ pressed: false })).backgroundColor).toBe('theme.surface');
        act(() => { option().props.onHoverIn(); });
        expect(flattenStyle(option().props.style({ pressed: false })).backgroundColor).toBe('theme.surfacePressed');
        act(() => { option().props.onHoverOut(); option().props.onPress(); });
        expect(flattenStyle(option().props.style({ pressed: false })).backgroundColor).toBe('theme.surfaceSelected');
    });

    it.each(['question-skip', 'question-close'])('%s dismisses without sending an answer', (testID) => {
        const onOptionPress = vi.fn();
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} onOptionPress={onOptionPress} />); });
        act(() => { renderer.root.findByProps({ testID }).props.onPress(); });
        expect(onOptionPress).not.toHaveBeenCalled();
        expect(renderer.root.findAllByProps({ testID: 'markdown-question-card' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'question-option-0' })).toHaveLength(0);
    });

    it.each(['answered', 'dismissed'] as const)('restores a persisted %s receipt as read-only after remount', status => {
        const onOptionPress = vi.fn();
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} optionKey="wire" onOptionPress={onOptionPress} />); });
        act(() => { renderer.unmount(); });
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} optionKey="wire" optionResponses={{ 'wire:1': { status, answer: '我选择', updatedAt: 1 } }} onOptionPress={onOptionPress} />); });
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
        expect(renderer.root.findAllByType('TextInput')).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'question-response-status' }).children).toContain(`agentInput.asyncQuestion.${status}`);
        expect(onOptionPress).not.toHaveBeenCalled();

        const leftLabelStyle = flattenStyle(textNode(renderer, 'tools.names.question')!.props.style);
        const badgeStyle = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status-badge' }).props.style);
        const statusStyle = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status' }).props.style);
        expect(leftLabelStyle.flex).toBe(1);
        expect(badgeStyle.flexShrink).toBe(0);
        expect(badgeStyle.flex).toBeUndefined();
        expect(statusStyle.flex).toBeUndefined();

        const chosenRowStyle = flattenStyle(renderer.root.findByProps({ testID: 'question-resolved-option-1' }).props.style);
        const otherRowStyle = flattenStyle(renderer.root.findByProps({ testID: 'question-resolved-option-0' }).props.style);
        const checkmarks = renderer.root.findAllByType('Ionicons').filter((icon: any) => icon.props.name === 'checkmark');
        if (status === 'answered') {
            expect(chosenRowStyle.backgroundColor).toBe('theme.surfaceSelected');
            expect(otherRowStyle.backgroundColor).toBe('transparent');
            expect(checkmarks).toHaveLength(1);
            expect(checkmarks[0].props.color).toBe('theme.text');
        } else {
            expect(chosenRowStyle.backgroundColor).toBe('transparent');
            expect(otherRowStyle.backgroundColor).toBe('transparent');
            expect(checkmarks).toHaveLength(0);
        }
    });

    it('does not duplicate a custom reply inside the answered question card and trims preset matches', async () => {
        const customReply = '是的，我先结合 goal-first-ops 来做任务拆解';
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire"
                    optionResponse={{ status: 'answered', answer: customReply, updatedAt: 2 }}
                    onOptionPress={vi.fn()}
                />,
            );
        });

        expect(renderer.root.findAllByProps({ testID: 'question-completed-answer' })).toHaveLength(0);
        expect(textNode(renderer, customReply)).toBeUndefined();
        expect(renderer.root.findAllByProps({ testID: 'question-resolved-option-0' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'question-resolved-option-1' })).toHaveLength(1);
        expect(flattenStyle(renderer.root.findByProps({ testID: 'question-resolved-option-0' }).props.style)).toMatchObject({
            backgroundColor: 'transparent',
            minHeight: 32,
        });
        expect(flattenStyle(textNode(renderer, 'AI 提议')!.props.style).color).toBe('theme.textSecondary');
        expect(renderer.root.findAllByType('Ionicons').filter((icon: any) => icon.props.name === 'checkmark')).toHaveLength(0);

        // Also ensure submitting a custom reply directly from the card does not echo it back inside the card.
        const onOptionPress = vi.fn().mockResolvedValue(undefined);
        act(() => {
            renderer.update(<MarkdownView markdown={QUESTION_MARKDOWN} optionKey="wire-custom" onOptionPress={onOptionPress} />);
        });
        act(() => { renderer.root.findByProps({ testID: 'question-custom-input' }).props.onChangeText(`  ${customReply}  `); });
        await act(async () => { await renderer.root.findByProps({ testID: 'question-send' }).props.onPress(); });
        expect(renderer.root.findAllByProps({ testID: 'question-completed-answer' })).toHaveLength(0);
        expect(textNode(renderer, customReply)).toBeUndefined();

        // Whitespace-only answered receipt leaves all options unselected.
        act(() => {
            renderer.update(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire-blank"
                    optionResponse={{ status: 'answered', answer: '   \n ', updatedAt: 3 }}
                    onOptionPress={vi.fn()}
                />,
            );
        });
        expect(renderer.root.findAllByType('Ionicons').filter((icon: any) => icon.props.name === 'checkmark')).toHaveLength(0);

        // Trimmed preset answer still highlights the matching option cleanly.
        act(() => {
            renderer.update(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire-trimmed"
                    optionResponse={{ status: 'answered', answer: '  我选择 \n', updatedAt: 4 }}
                    onOptionPress={vi.fn()}
                />,
            );
        });
        expect(flattenStyle(renderer.root.findByProps({ testID: 'question-resolved-option-1' }).props.style).backgroundColor).toBe('theme.surfaceSelected');
        expect(flattenStyle(textNode(renderer, '我选择')!.props.style).color).toBe('theme.text');
        expect(flattenStyle(textNode(renderer, 'AI 提议')!.props.style).color).toBe('theme.textSecondary');
    });

    it('avoids duplicate question title in read-only inactive history and scales inline code in resolved titles', () => {
        const markdown = '是否修改 `MarkdownView.tsx`？\n\n<options>\n<option>是</option>\n<option>否</option>\n</options>';
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView markdown={markdown} optionsInactive />,
            );
        });

        // Preceding question paragraph must not duplicate above the resolved card even without onOptionPress.
        const codeNodes = renderer.root.findAllByType('Text').filter((node: any) => node.props.children === 'MarkdownView.tsx');
        expect(codeNodes).toHaveLength(1);
        expect(flattenStyle(codeNodes[0].props.style)).toMatchObject({ fontSize: 14.5, lineHeight: 21 });
        expect(flattenStyle(renderer.root.findByProps({ testID: 'question-response-status-badge' }).props.style)).toMatchObject({
            flexShrink: 0,
            backgroundColor: 'theme.surfaceHigh',
        });
        expect(renderer.root.findByProps({ testID: 'question-response-status' }).children).toContain('agentInput.codexPermissionMode.readOnly');
    });

    it('maintains readable WCAG contrast for resolved question card surfaces across all registered themes', () => {
        const compositeOver = (fg: string, bg: string) => {
            const top = Color(fg);
            const base = Color(bg);
            const alpha = top.alpha();
            return Color.rgb(
                Math.round(top.red() * alpha + base.red() * (1 - alpha)),
                Math.round(top.green() * alpha + base.green() * (1 - alpha)),
                Math.round(top.blue() * alpha + base.blue() * (1 - alpha)),
            );
        };

        for (const [name, theme] of Object.entries(appThemes)) {
            const answeredPillBg = compositeOver(
                multiplyColorOpacity(theme.colors.success, theme.dark ? 0.15 : 0.12),
                theme.colors.surface,
            );
            const answeredText = Color(theme.dark ? theme.colors.success : theme.colors.text);
            expect(answeredText.contrast(answeredPillBg), `${name} answered pill text`).toBeGreaterThanOrEqual(4.5);
            expect(answeredText.contrast(Color(theme.colors.surface)), `${name} answered header icon`).toBeGreaterThanOrEqual(4.5);

            const chosenNumBg = compositeOver(
                multiplyColorOpacity(theme.colors.accent, 0.16),
                theme.colors.surfaceSelected,
            );
            expect(Color(theme.colors.text).contrast(chosenNumBg), `${name} chosen option numeral`).toBeGreaterThanOrEqual(4.5);
            expect(Color(theme.colors.text).contrast(Color(theme.colors.surfaceSelected)), `${name} chosen checkmark`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('renders translucent answered status badge and chosen numeral from live theme values on dark and light switch', () => {
        unistylesState.themeOverride = appThemes.dreamskinDark;
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire-live-theme"
                    optionResponse={{ status: 'answered', answer: '我选择', updatedAt: 10 }}
                    onOptionPress={vi.fn()}
                />,
            );
        });

        const darkBadge = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status-badge' }).props.style);
        const darkStatusText = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status' }).props.style);
        const darkChosenRow = renderer.root.findByProps({ testID: 'question-resolved-option-1' });
        const darkChosenNumber = flattenStyle(darkChosenRow.children[0].props.style);
        expect(darkBadge.backgroundColor).toBe(multiplyColorOpacity(appThemes.dreamskinDark.colors.success, 0.15));
        expect(darkBadge.backgroundColor).not.toBe(appThemes.dreamskinDark.colors.success);
        expect(darkStatusText.color).toBe(appThemes.dreamskinDark.colors.success);
        expect(darkChosenNumber.backgroundColor).toBe(multiplyColorOpacity(appThemes.dreamskinDark.colors.accent, 0.16));
        expect(darkChosenNumber.backgroundColor).not.toBe(appThemes.dreamskinDark.colors.accent);

        // Live switch from dark to light updates badge fill/text and header icon without relying on static StyleSheet.create cache.
        unistylesState.themeOverride = appThemes.caramelLight;
        act(() => {
            renderer.update(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire-live-theme"
                    optionResponse={{ status: 'answered', answer: '我选择', updatedAt: 10 }}
                    onOptionPress={vi.fn()}
                />,
            );
        });
        const lightBadge = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status-badge' }).props.style);
        const lightStatusText = flattenStyle(renderer.root.findByProps({ testID: 'question-response-status' }).props.style);
        const lightHeaderIcon = renderer.root.findAllByType('Ionicons').find((icon: any) => icon.props.name === 'checkmark-circle-outline');
        expect(lightBadge.backgroundColor).toBe(multiplyColorOpacity(appThemes.caramelLight.colors.success, 0.12));
        expect(lightStatusText.color).toBe(appThemes.caramelLight.colors.text);
        expect(lightHeaderIcon.props.color).toBe(appThemes.caramelLight.colors.text);
    });

    it('keeps a skipped card available if its persistent receipt fails', async () => {
        const onDismiss = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} optionKey="wire" onOptionDismiss={onDismiss} onOptionPress={vi.fn()} />); });
        await act(async () => { await renderer.root.findByProps({ testID: 'question-skip' }).props.onPress(); });
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(1);
        await act(async () => { await renderer.root.findByProps({ testID: 'question-skip' }).props.onPress(); });
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
        expect(onDismiss).toHaveBeenCalledTimes(2);
    });

    it('leaves an incomplete history window inert without inventing a skipped receipt', () => {
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} optionsInactive onOptionPress={vi.fn()} />); });
        expect(renderer.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'question-response-status' }).children).toContain('agentInput.codexPermissionMode.readOnly');
    });

    it('leaves restricted history inert and preserves its question text', () => {
        act(() => { renderer = TestRenderer.create(<MarkdownView markdown={QUESTION_MARKDOWN} readOnly onOptionPress={vi.fn()} />); });
        expect(textNode(renderer, '由谁决定？')).toBeDefined();
        expect(renderer.root.findAllByType('Pressable')).toHaveLength(0);
    });

    it('highlights only the Steward preference-matched option without auto-selecting or submitting it', () => {
        const onOptionPress = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={QUESTION_MARKDOWN}
                    optionKey="wire"
                    onOptionPress={onOptionPress}
                    optionRecommendation={{
                        optionGroupKey: 'wire:1',
                        optionIndex: 1,
                        optionText: '我选择',
                        basis: 'happy 项目 · 4 次选择',
                    }}
                />,
            );
        });
        expect(renderer.root.findAllByProps({ testID: 'question-option-steward-badge-0' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'question-option-steward-badge-1' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'question-option-steward-basis-1' })).toHaveLength(1);
        expect(onOptionPress).not.toHaveBeenCalled();
    });

    it('restricts Steward option recommendation badge strictly to the matching optionGroupKey when multiple <options> groups exist (P2-12)', () => {
        const multiGroupMarkdown = [
            '第一组问题？',
            '',
            '<options>',
            '<option>选项 A</option>',
            '<option>相同文案</option>',
            '</options>',
            '',
            '第二组问题？',
            '',
            '<options>',
            '<option>选项 B</option>',
            '<option>相同文案</option>',
            '</options>',
        ].join('\n');
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={multiGroupMarkdown}
                    optionKey="wire"
                    onOptionPress={vi.fn()}
                    optionRecommendation={{
                        optionGroupKey: 'wire:3',
                        optionIndex: 1,
                        optionText: '相同文案',
                        basis: '仅匹配第二组',
                    }}
                />,
            );
        });
        // Two question cards exist, both have index-1 "相同文案", but ONLY the card matching wire:3 gets the badge!
        expect(renderer.root.findAllByProps({ testID: 'markdown-question-card' })).toHaveLength(2);
        expect(renderer.root.findAllByProps({ testID: 'question-option-steward-badge-1' })).toHaveLength(1);
    });

    it('includes optionIndex alongside responseKey when submitting a selected option (P2-12)', async () => {
        const onOptionPress = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView markdown={QUESTION_MARKDOWN} optionKey="wire" onOptionPress={onOptionPress} />,
            );
        });
        act(() => { renderer.root.findByProps({ testID: 'question-option-1' }).props.onPress(); });
        await act(async () => { await renderer.root.findByProps({ testID: 'question-send' }).props.onPress(); });
        expect(onOptionPress).toHaveBeenCalledWith({
            title: '我选择',
            responseKey: 'wire:1',
            optionIndex: 1,
        });
    });

    it('opens an opted-in read-only document link in the existing workspace and reuses its tab', async () => {
        const controller = new FileWorkspaceController({
            root: '/work',
            read: async path => ({ content: path.endsWith('字幕.md') ? '# 字幕正文' : '# 素材清单', hash: path }),
            write: vi.fn(),
        });
        await controller.open('/work/清单.md');
        const openReference = vi.fn((path: string) => controller.open(path));
        const workspace = { enabled: true, root: '/work', openReference } as any;
        vi.mocked(openExternalUrl).mockClear();
        act(() => {
            renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace}>
                <MarkdownView markdown={'| 书目 | 字幕 |\n| --- | --- |\n| 逆转 | [时间轴字幕](/work/字幕.md) |'} readOnly fileLinks sessionId="s" />
            </FileWorkspaceContext.Provider>);
        });
        const link = textNode(renderer, '时间轴字幕');
        expect(link.props.accessibilityRole).toBe('link');
        await act(async () => { link.props.onClick(); });
        await act(async () => { link.props.onClick(); });
        expect(controller.getSnapshot().active).toBe('/work/字幕.md');
        expect(controller.getSnapshot().documents['/work/字幕.md'].content).toBe('# 字幕正文');
        expect(controller.getSnapshot().tabs).toEqual(['/work/清单.md', '/work/字幕.md']);
        expect(openExternalUrl).not.toHaveBeenCalled();
    });

    it.each(['plain', 'bold', 'italic'])('opens a %s Skill link through the active desktop workspace navigation policy', async format => {
        const openReference = vi.fn();
        const workspace = { sessionId: 's', enabled: true, root: '/work', openReference } as any;
        const path = '/Users/alice/.codex/skills/design-ops/references/图标/index.md';
        const linkMarkdown = `[图标索引](${path})`;
        const markdown = format === 'bold' ? `**刷新后，点击 ${linkMarkdown} 即可。**`
            : format === 'italic' ? `*打开 ${linkMarkdown}。*` : linkMarkdown;
        act(() => {
            renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace}>
                <MarkdownView markdown={markdown} sessionId="s" />
            </FileWorkspaceContext.Provider>);
        });
        const link = textNode(renderer, '图标索引');
        expect(link).toBeDefined();
        expect(link.props.accessibilityRole).toBe('link');
        await act(async () => { await link.props.onClick(); });
        expect(openReference).toHaveBeenCalledExactlyOnceWith(path);
        expect(navigation.push).not.toHaveBeenCalled();
        expect(navigation.navigate).not.toHaveBeenCalled();
        expect(openExternalUrl).not.toHaveBeenCalled();
    });

    it('keeps chat links inside the project in the current workspace', () => {
        const openReference = vi.fn();
        const workspace = { sessionId: 's', enabled: true, root: '/work', openReference } as any;
        act(() => {
            renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace}>
                <MarkdownView markdown="[说明](/work/README.md)" sessionId="s" />
            </FileWorkspaceContext.Provider>);
        });
        act(() => { textNode(renderer, '说明').props.onClick(); });
        expect(openReference).toHaveBeenCalledExactlyOnceWith('/work/README.md');
        expect(navigation.push).not.toHaveBeenCalled();
        expect(navigation.navigate).not.toHaveBeenCalled();
    });

    it('keeps restricted previews and their outside paths inert while preserving external links', () => {
        const openReference = vi.fn();
        const workspace = { enabled: true, root: '/work', openReference } as any;
        const markdown = '[本地](/work/字幕.md) [越界](/outside/secret.md) [网站](https://example.com)';
        const render = (fileLinks?: boolean) => <FileWorkspaceContext.Provider value={workspace}>
            <MarkdownView markdown={markdown} readOnly fileLinks={fileLinks} sessionId="s" />
        </FileWorkspaceContext.Provider>;
        act(() => { renderer = TestRenderer.create(render()); });
        expect(textNode(renderer, '本地').props.onClick).toBeUndefined();
        act(() => { renderer.update(render(false)); });
        expect(textNode(renderer, '本地').props.onClick).toBeUndefined();
        act(() => { renderer.update(render(true)); });
        expect(textNode(renderer, '越界').props.onClick).toBeUndefined();
        act(() => { textNode(renderer, '网站').props.onClick(); });
        expect(openExternalUrl).toHaveBeenCalledWith('https://example.com');
        expect(openReference).not.toHaveBeenCalled();
    });

    it('renders ordinary blockquotes and all GitHub alert callouts with theme tokens and localized labels', () => {
        const md = [
            '> Ordinary quote',
            '',
            '> [!note]',
            '> Note line 1',
            '> Note line 2',
            '',
            '> [!TIP]',
            '> Helpful tip',
            '',
            '> [!IMPORTANT]',
            '> Key requirement',
            '',
            '> [!WARNING]',
            '> Watch out',
            '',
            '> [!CAUTION]',
            '> Destructive action',
        ].join('\n');

        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown={md} typography="chatMono" />);
        });

        const plainQuote = renderer.root.findByProps({ testID: 'markdown-blockquote' });
        expect(flattenStyle(plainQuote.props.style).borderLeftColor).toBe('theme.markdown.blockquoteBorder');
        expect(textNode(renderer, 'Ordinary quote')).toBeDefined();

        const alerts = [
            ['note', 'markdown.alertNote', 'information-circle-outline'],
            ['tip', 'markdown.alertTip', 'bulb-outline'],
            ['important', 'markdown.alertImportant', 'alert-circle-outline'],
            ['warning', 'markdown.alertWarning', 'warning-outline'],
            ['caution', 'markdown.alertCaution', 'stop-circle-outline'],
        ] as const;

        for (const [kind, labelKey, iconName] of alerts) {
            const container = renderer.root.findByProps({ testID: `markdown-alert-${kind}` });
            expect(container.props.role).toBe('note');
            expect(container.props.dataSet).toEqual({ markdownAlert: kind });
            expect(flattenStyle(container.props.style).borderLeftColor).toBe(`theme.markdown.alerts.${kind}.border`);

            const header = renderer.root.findByProps({ testID: `markdown-alert-header-${kind}` });
            const icon = header.findByType('Ionicons');
            expect(icon.props.name).toBe(iconName);
            expect(icon.props.color).toBe(`theme.markdown.alerts.${kind}.title`);

            const label = textNode(renderer, labelKey);
            expect(label).toBeDefined();
            expect(flattenStyle(label.props.style)).toMatchObject({
                color: `theme.markdown.alerts.${kind}.title`,
                fontFamily: 'MapleMonoNL-SemiBold',
            });
        }

        expect(textNode(renderer, 'Note line 1\nNote line 2')).toBeDefined();
    });

    it.each(['default', 'foldedPrompt'] as const)('renders a titled warning with a themed header in %s messages', variant => {
        act(() => {
            renderer = TestRenderer.create(<MarkdownView
                markdown={'> [!warning] 买双 ISP 唯一要避的坑\n> 正文包含 **独享** 和 `IP`。'}
                typography="chatMono"
                variant={variant}
                readOnly
            />);
        });

        const container = renderer.root.findByProps({ testID: 'markdown-alert-warning' });
        const header = container.findByProps({ testID: 'markdown-alert-header-warning' });
        expect(header.findByType('Ionicons').props.name).toBe('warning-outline');
        const title = textNode(renderer, '买双 ISP 唯一要避的坑');
        expect(title).toBeDefined();
        expect(flattenStyle(title.props.style)).toMatchObject({
            color: 'theme.markdown.alerts.warning.title',
            fontFamily: 'MapleMonoNL-SemiBold',
        });
        expect(textNode(renderer, 'markdown.alertWarning')).toBeUndefined();
        expect(textNode(renderer, '[!warning]')).toBeUndefined();
        expect(textNode(renderer, '正文包含 ')).toBeDefined();
        expect(textNode(renderer, '独享')).toBeDefined();
        expect(textNode(renderer, 'IP')).toBeDefined();
    });

    it('renders <br> inside table cells as line breaks without literal tags', () => {
        const md = [
            '| 方案 | 价格 |',
            '| --- | --- |',
            '| A | $3.5~$6 / 月<br>按小时计费 |',
        ].join('\n');

        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown={md} />);
        });

        expect(textNode(renderer, '$3.5~$6 / 月\n按小时计费')).toBeDefined();
        expect(textNode(renderer, '$3.5~$6 / 月<br>按小时计费')).toBeUndefined();
    });

    it('keeps foldedPrompt alert titles on MapleMonoNL-SemiBold without synthetic bold weight', () => {
        act(() => {
            renderer = TestRenderer.create(<MarkdownView markdown={'> [!NOTE]'} variant="foldedPrompt" />);
        });

        const label = textNode(renderer, 'markdown.alertNote');
        expect(flattenStyle(label.props.style)).toMatchObject({
            fontFamily: 'MapleMonoNL-SemiBold',
            fontWeight: 'normal',
            color: 'theme.markdown.alerts.note.title',
        });
        const header = renderer.root.findByProps({ testID: 'markdown-alert-header-note' });
        expect(flattenStyle(header.props.style).marginBottom).toBe(0);
    });
});

it('exposes point-pick targets only when the document opts in, without changing text', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MarkdownView markdown={'# Heading\n\nBody paragraph.\n\n> [!note]\n> Quoted note.'} readOnly annotationTargets />); });
    const targets = () => renderer.root.findAll((node: any) => node.type === 'View' && node.props.dataSet?.annotationBlock);
    expect(targets().map((node: any) => node.props.dataSet?.annotationBlock)).toEqual(['header', 'text', 'blockquote']);
    act(() => renderer.update(<MarkdownView markdown={'# Heading\n\nBody paragraph.\n\n> [!note]\n> Quoted note.'} readOnly />));
    expect(targets()).toHaveLength(0);
    expect(renderer.root.findAllByType('Text').some((node: any) => node.props.children?.props?.spans?.[0]?.text === 'Body paragraph.')).toBe(true);
    act(() => renderer.unmount());
});

describe('MarkdownView retired image-style options', () => {
    it('renders historical and mixed image-style options non-interactively while preserving nested and subsequent option responseKeys', async () => {
        const onOptionPress = vi.fn();
        const markdown = [
            '推荐续生成选项：',
            '<options>',
            '<option>[[gpt-image-style:ghibli-dream]] 吉卜力梦境</option>',
            '<option>普通混合项</option>',
            '</options>',
            '',
            '> 嵌套里的确认？',
            '> <options>',
            '> <option>保留原图</option>',
            '> <option>重新生成</option>',
            '> </options>',
            '',
            '接下来怎么做？',
            '<options>',
            '<option>继续优化</option>',
            '<option>结束</option>',
            '</options>',
        ].join('\n');

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={markdown}
                    optionKey="msg-1"
                    onOptionPress={onOptionPress}
                />,
            );
        });

        try {
            // Historical/mixed image-style group stays non-interactive and strips raw markers.
            const retiredGroup = renderer.root.findByProps({ testID: 'markdown-retired-image-style-options' });
            expect(retiredGroup.findAllByType('Pressable')).toHaveLength(0);
            expect(textNode(renderer, '推荐续生成选项：')).toBeDefined();
            expect(textNode(renderer, '吉卜力梦境')).toBeDefined();
            expect(textNode(renderer, '普通混合项')).toBeDefined();
            expect(textNode(renderer, '[[gpt-image-style:ghibli-dream]] 吉卜力梦境')).toBeUndefined();

            // Nested blockquote options and trailing ordinary options remain interactive
            // and keep exact responseKey parity with stewardTurn.extractOptionGroupsFromMarkdown.
            const extractedGroups = extractOptionGroupsFromMarkdown(markdown, 'msg-1');
            expect(extractedGroups).toEqual([
                { key: 'msg-1:q2:1', items: ['保留原图', '重新生成'] },
                { key: 'msg-1:4', items: ['继续优化', '结束'] },
            ]);

            const questionCards = renderer.root.findAllByProps({ testID: 'markdown-question-card' });
            expect(questionCards).toHaveLength(2);

            // Submit the first option in the nested blockquote card and verify responseKey.
            act(() => {
                questionCards[0].findByProps({ testID: 'question-option-0' }).props.onPress();
            });
            await act(async () => {
                await questionCards[0].findByProps({ testID: 'question-send' }).props.onPress();
            });
            expect(onOptionPress).toHaveBeenCalledWith({
                title: '保留原图',
                responseKey: 'msg-1:q2:1',
                optionIndex: 0,
            });

            // Submit the second option in the trailing card and verify responseKey.
            act(() => {
                questionCards[1].findByProps({ testID: 'question-option-1' }).props.onPress();
            });
            await act(async () => {
                await questionCards[1].findByProps({ testID: 'question-send' }).props.onPress();
            });
            expect(onOptionPress).toHaveBeenCalledWith({
                title: '结束',
                responseKey: 'msg-1:4',
                optionIndex: 1,
            });
        } finally {
            act(() => renderer.unmount());
        }
    });

    it('falls back to style id when a historical marker has no label and stays non-interactive even with a saved response', () => {
        const onOptionPress = vi.fn();
        const markdown = [
            '<options>',
            '<option>[[gpt-image-style:cyberpunk-neon]]</option>',
            '</options>',
        ].join('\n');

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <MarkdownView
                    markdown={markdown}
                    optionKey="msg-legacy"
                    optionResponse={{ status: 'answered', answer: 'old', updatedAt: 1 }}
                    onOptionPress={onOptionPress}
                />,
            );
        });

        try {
            const retiredGroup = renderer.root.findByProps({ testID: 'markdown-retired-image-style-options' });
            expect(retiredGroup.findAllByType('Pressable')).toHaveLength(0);
            expect(textNode(renderer, 'cyberpunk-neon')).toBeDefined();
            expect(textNode(renderer, '[[gpt-image-style:cyberpunk-neon]]')).toBeUndefined();
            expect(onOptionPress).not.toHaveBeenCalled();
        } finally {
            act(() => renderer.unmount());
        }
    });
});
