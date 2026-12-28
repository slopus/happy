import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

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
            const gesture = { minDuration: () => gesture, onStart: () => gesture, runOnJS: () => gesture };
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
            if (['surface', 'surfaceHigh', 'surfacePressed', 'surfaceSelected', 'blockquoteBorder', 'border', 'title', 'text', 'textSecondary', 'accent', 'success', 'divider', 'tint'].includes(key)) {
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
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn(), navigate: vi.fn() }) }));
vi.mock('@/hooks/useDesktopFileWorkspaceAvailable', () => ({ useDesktopFileWorkspaceAvailable: () => true }));
vi.mock('expo-web-browser', () => ({}));
vi.mock('./MermaidRenderer', () => ({ MermaidRenderer: 'MermaidRenderer' }));
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => {
        if (key === 'agentInput.multiSelectCount') return `已选 ${params?.count} 项`;
        if (key === 'agentInput.multiSelectSummaryHeader') return `已确认勾选（${params?.count} 项）：`;
        if (key === 'agentInput.multiSelectConfirm') return `确认提交（已选 ${params?.count} 项）`;
        return key;
    },
}));
vi.mock('./linkUtils', () => ({ isHttpMarkdownLink: (url: string) => url.startsWith('http') }));
vi.mock('@/utils/openExternalUrl', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('./CodeBlockCopyButton', () => ({ CodeBlockCopyButton: 'CodeBlockCopyButton' }));

import { appThemes } from '@/themePacks';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { extractOptionGroupsFromMarkdown } from '@/sync/stewardTurn';
import { MarkdownView } from './MarkdownView';

const MULTI_MD = [
    '请选择本次要执行的清理项：',
    '<options mode="multi" confirm="确认并清理">',
    '  <option checked risk="safe" group="零风险默认勾选">清理已合并 worktree (2.4 GB)</option>',
    '  <option risk="warn" group="需人工确认">重启后台容器镜像 (3.8 GB)</option>',
    '</options>',
].join('\n');

function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
    if (typeof style === 'object') return style as Record<string, unknown>;
    return {};
}

describe('MarkdownView multi-select options card', () => {
    afterEach(() => {
        unistylesState.themeOverride = null;
    });

    it('pre-checks defaultChecked items, updates count live, submits structured checklist, and locks read-only', async () => {
        const onOptionPress = vi.fn().mockResolvedValue(undefined);
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(
                <MarkdownView markdown={MULTI_MD} optionKey="msg-1" onOptionPress={onOptionPress} />,
            );
        });

        const opt0 = tree.root.findByProps({ testID: 'question-option-0' });
        const opt1 = tree.root.findByProps({ testID: 'question-option-1' });
        expect(opt0.props.accessibilityRole).toBe('checkbox');
        expect(opt0.props['aria-checked']).toBe(true);
        expect(opt1.props['aria-checked']).toBe(false);
        expect(tree.root.findByProps({ testID: 'question-option-group-0' }).props.children).toBe('零风险默认勾选');
        expect(tree.root.findByProps({ testID: 'question-option-risk-0' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'question-option-risk-1' })).toBeTruthy();

        const countBadgeText = tree.root.findByProps({ testID: 'question-multi-count' }).findAllByType('Text')[0];
        expect(countBadgeText.props.children).toBe('已选 1 项');

        // Toggle second item ON -> count updates to 2
        await act(async () => {
            opt1.props.onPress();
        });
        expect(tree.root.findByProps({ testID: 'question-option-1' }).props['aria-checked']).toBe(true);
        expect(tree.root.findByProps({ testID: 'question-multi-count' }).findAllByType('Text')[0].props.children).toBe('已选 2 项');

        // Submit -> sends structured checklist with selectedItems and locks into read-only receipt
        const sendBtn = tree.root.findByProps({ testID: 'question-send' });
        expect(sendBtn.findAllByType('Text')[0].props.children).toBe('确认并清理 (2)');
        await act(async () => {
            await sendBtn.props.onPress();
        });

        expect(onOptionPress).toHaveBeenCalledTimes(1);
        expect(onOptionPress).toHaveBeenCalledWith({
            title: '已确认勾选（2 项）：\n- 清理已合并 worktree (2.4 GB)\n- 重启后台容器镜像 (3.8 GB)',
            responseKey: 'msg-1:1',
            selectedItems: ['清理已合并 worktree (2.4 GB)', '重启后台容器镜像 (3.8 GB)'],
        });

        // Resolved state shows single checkbox checkmark (no duplicate trailing checkmark) and removes interactive submit button
        const resolved0 = tree.root.findByProps({ testID: 'question-resolved-option-0' });
        expect(resolved0).toBeTruthy();
        expect(resolved0.findAllByType('Ionicons')).toHaveLength(1);
        expect(tree.root.findByProps({ testID: 'question-resolved-option-1' })).toBeTruthy();
        expect(tree.root.findAllByProps({ testID: 'question-send' })).toHaveLength(0);
    });

    it('applies defaultChecked to newly streamed multi-select items without clobbering user toggles and keeps light-theme contrast high', async () => {
        const caramelLight = appThemes.caramelLight;
        unistylesState.themeOverride = caramelLight as unknown as Record<string, unknown>;
        const onOptionPress = vi.fn().mockResolvedValue(undefined);
        const partialMd = [
            '<options mode="multi">',
            '  <option checked risk="safe">项 1</option>',
            '</options>',
        ].join('\n');
        const fullMd = [
            '<options mode="multi">',
            '  <option checked risk="safe">项 1</option>',
            '  <option checked risk="warn">项 2</option>',
            '</options>',
        ].join('\n');

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <MarkdownView markdown={partialMd} optionKey="stream-1" onOptionPress={onOptionPress} />,
            );
        });

        // Verify accessibilityState omits redundant selected flag and light theme uses high-contrast text tokens
        const opt0 = tree.root.findByProps({ testID: 'question-option-0' });
        expect(opt0.props.accessibilityState).toEqual({ checked: true, disabled: false });
        const safeText = tree.root.findByProps({ testID: 'question-option-risk-0' }).findAllByType('Text')[0];
        expect(flattenStyle(safeText.props.style).color).toBe(caramelLight.colors.markdown.alerts.tip.title);
        const countText = tree.root.findByProps({ testID: 'question-multi-count' }).findAllByType('Text')[0];
        expect(flattenStyle(countText.props.style).color).toBe(caramelLight.colors.text);

        // User unchecks item 0 before item 1 streams in
        await act(async () => {
            opt0.props.onPress();
        });
        expect(tree.root.findByProps({ testID: 'question-option-0' }).props['aria-checked']).toBe(false);

        // Streamed update appends item 1 with defaultChecked -> item 1 auto-checked, user's uncheck on item 0 preserved
        await act(async () => {
            tree.update(
                <MarkdownView markdown={fullMd} optionKey="stream-1" onOptionPress={onOptionPress} />,
            );
        });
        expect(tree.root.findByProps({ testID: 'question-option-0' }).props['aria-checked']).toBe(false);
        expect(tree.root.findByProps({ testID: 'question-option-1' }).props['aria-checked']).toBe(true);
        const warnText = tree.root.findByProps({ testID: 'question-option-risk-1' }).findAllByType('Text')[0];
        expect(flattenStyle(warnText.props.style).color).toBe(caramelLight.colors.markdown.alerts.warning.title);
    });

    it('uses ginghamDark semantic theme tokens exclusively for checked, count, and risk badges', async () => {
        const ginghamDark = appThemes.ginghamDark;
        unistylesState.themeOverride = ginghamDark as unknown as Record<string, unknown>;
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(
                <MarkdownView markdown={MULTI_MD} optionKey="msg-gd" onOptionPress={vi.fn()} />,
            );
        });

        const checkbox0Style = flattenStyle(tree.root.findByProps({ testID: 'question-option-checkbox-0' }).props.style);
        expect(checkbox0Style.backgroundColor).toBe(ginghamDark.colors.accent);
        expect(checkbox0Style.borderColor).toBe(ginghamDark.colors.accent);

        const countBadgeStyle = flattenStyle(tree.root.findByProps({ testID: 'question-multi-count' }).props.style);
        expect(countBadgeStyle.backgroundColor).toBe(multiplyColorOpacity(ginghamDark.colors.accent, 0.18));

        const safeRiskStyle = flattenStyle(tree.root.findByProps({ testID: 'question-option-risk-0' }).props.style);
        expect(safeRiskStyle.backgroundColor).toBe(multiplyColorOpacity(ginghamDark.colors.success, 0.18));

        const warnRiskStyle = flattenStyle(tree.root.findByProps({ testID: 'question-option-risk-1' }).props.style);
        expect(warnRiskStyle.backgroundColor).toBe(multiplyColorOpacity(ginghamDark.colors.box.warning.border, 0.2));
    });

    it('skips multi-select blocks during Steward single-choice auto-recommendation while keeping single-select intact', () => {
        expect(extractOptionGroupsFromMarkdown(MULTI_MD, 'msg-1')).toEqual([]);
        const singleMd = '下一步？\n<options>\n<option>继续</option>\n<option>暂停</option>\n</options>';
        expect(extractOptionGroupsFromMarkdown(singleMd, 'msg-2')).toEqual([
            { key: 'msg-2:1', items: ['继续', '暂停'] },
        ]);
    });
});
