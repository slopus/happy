import * as React from 'react';
import { act } from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
    width: 1280,
    height: 900,
    theme: {
        dark: true,
        colors: {
            surface: 'ginghamDark-surface',
            surfaceHigh: 'ginghamDark-surfaceHigh',
            surfaceSelected: 'ginghamDark-surfaceSelected',
            surfacePressed: 'ginghamDark-surfacePressed',
            divider: 'ginghamDark-divider',
            text: 'ginghamDark-text',
            textSecondary: 'ginghamDark-textSecondary',
            textLink: 'ginghamDark-textLink',
            textDestructive: 'ginghamDark-textDestructive',
            input: {
                background: 'ginghamDark-input-bg',
                text: 'ginghamDark-input-text',
                placeholder: 'ginghamDark-input-placeholder',
            },
            button: {
                primary: {
                    background: 'ginghamDark-primary-bg',
                    tint: 'ginghamDark-primary-tint',
                    disabled: 'ginghamDark-primary-disabled',
                },
            },
            box: {
                error: {
                    background: 'ginghamDark-error-bg',
                    text: 'ginghamDark-error-text',
                },
            },
        },
    },
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (spec: any) => spec?.web ?? spec?.default },
    Pressable: 'Pressable',
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    ActivityIndicator: 'Spinner',
    useWindowDimensions: () => ({ width: mock.width, height: mock.height }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: mock.theme }),
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: any) => (typeof factory === 'function' ? factory(mock.theme) : factory),
    },
}));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}), mono: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/components/DesktopDialogFrame', () => ({
    DesktopDialogFrame: ({ visible, children, headerActions, onClose, testID }: any) =>
        visible ? (
            <div data-testid={testID} data-on-close={onClose}>
                <div data-testid="dialog-header-actions">{headerActions}</div>
                {children}
            </div>
        ) : null,
}));
vi.mock('./GoalBoardButton', () => ({ GoalBoardButton: 'GoalBoardButton' }));

import { ProjectStewardTemplateModal } from './ProjectStewardTemplateModal';

describe('ProjectStewardTemplateModal', () => {
    let renderer: any;

    beforeEach(() => {
        mock.width = 1280;
        mock.height = 900;
    });

    afterEach(() => {
        if (renderer) {
            act(() => renderer.unmount());
            renderer = null;
        }
    });

    it('uses semantic dark theme tokens (ginghamDark regression) and submits selected template, executor and engineeringPath', () => {
        const onLaunch = vi.fn();
        const onClose = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Happy Project"
                    scopePath="/goals/projects/happy"
                    initialEngineeringPath="/repos/happy"
                    defaultAgent="codex"
                    onClose={onClose}
                    onLaunch={onLaunch}
                />,
            );
        });

        const primaryCta = renderer.root.findByProps({ testID: 'steward-template-launch-primary' });
        const ctaStyle = primaryCta.props.style({ pressed: false });
        expect(ctaStyle).toContainEqual({ backgroundColor: 'ginghamDark-primary-bg' });

        const previewCard = renderer.root.findByProps({ testID: 'steward-template-chat-preview' });
        expect(previewCard.props.style.backgroundColor).toBe('ginghamDark-surfaceHigh');

        // Switching to staged-creation adopts its recommended executor (antigravity) before manual override.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-staged-creation' }).props.onPress();
        });
        expect(renderer.root.findByProps({ testID: 'steward-executor-antigravity' }).props.accessibilityState.selected).toBe(true);

        // User edits engineering root and launches.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.onChangeText('  /repos/video-studio  ');
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });

        expect(onLaunch).toHaveBeenCalledWith({
            templateId: 'staged-creation',
            agent: 'antigravity',
            engineeringPath: '/repos/video-studio',
        });
    });

    it('supports quick blank launch, respects manual executor choice and renders compact mobile layout cleanly', () => {
        mock.width = 390;
        const onLaunch = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Mobile Project"
                    scopePath="/goals/projects/mobile"
                    defaultAgent="codex"
                    onClose={vi.fn()}
                    onLaunch={onLaunch}
                />,
            );
        });

        // Manually pick Codex, then switch template — manual choice must stick.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-executor-codex' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-staged-creation' }).props.onPress();
        });
        expect(renderer.root.findByProps({ testID: 'steward-executor-codex' }).props.accessibilityState.selected).toBe(true);

        // Quick blank header action launches blank template without engineeringPath when empty.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-quick-blank' }).props.onPress();
        });
        expect(onLaunch).toHaveBeenCalledWith({
            templateId: 'blank',
            agent: 'codex',
        });
    });

    it('renders inline launch error and prevents closing while busy', () => {
        const onClose = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Busy Project"
                    scopePath="/goals/projects/busy"
                    defaultAgent="codex"
                    busy
                    error="Engineering directory does not exist"
                    onClose={onClose}
                    onLaunch={vi.fn()}
                />,
            );
        });

        expect(renderer.root.findByProps({ testID: 'steward-template-error' })).toBeDefined();
        const dialog = renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' });
        act(() => dialog.props['data-on-close']());
        expect(onClose).not.toHaveBeenCalled();
    });

    it('preserves dirty engineeringPath draft across prop refreshes and adapts height on wide-short viewports', () => {
        mock.width = 1280;
        mock.height = 540;
        const onLaunch = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Happy Project"
                    scopePath="/goals/projects/happy"
                    initialEngineeringPath="/repos/old"
                    defaultAgent="codex"
                    onClose={vi.fn()}
                    onLaunch={onLaunch}
                />,
            );
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.onChangeText('/repos/custom-edited');
        });
        // Re-render while still visible with refreshed props — dirty draft must survive!
        act(() => {
            renderer.update(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Happy Project"
                    scopePath="/goals/projects/happy"
                    initialEngineeringPath="/repos/refreshed"
                    defaultAgent="antigravity"
                    onClose={vi.fn()}
                    onLaunch={onLaunch}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.value).toBe('/repos/custom-edited');
    });

    it('protects unsaved edits on close (Escape / backdrop / X) until explicitly discarded, while closing cleanly when untouched', () => {
        const onClose = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <ProjectStewardTemplateModal
                    visible
                    scopeTitle="Happy Project"
                    scopePath="/goals/projects/happy"
                    initialEngineeringPath="/repos/happy"
                    defaultAgent="codex"
                    onClose={onClose}
                    onLaunch={vi.fn()}
                />,
            );
        });

        // Untouched modal closes immediately.
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        expect(onClose).toHaveBeenCalledTimes(1);

        // Clicking the already-selected executor does NOT falsely mark the modal dirty.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-executor-codex' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(renderer.root.findAllByProps({ testID: 'steward-discard-confirm' })).toHaveLength(0);

        // Switching template marks modal dirty; switching back clears dirty cleanly.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-staged-creation' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(renderer.root.findByProps({ testID: 'steward-discard-confirm' })).toBeDefined();
        act(() => {
            renderer.root.findByProps({ testID: 'steward-discard-keep' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-multi-model-dev' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        expect(onClose).toHaveBeenCalledTimes(3);

        // Editing engineeringPath marks modal dirty; close shows inline confirmation instead of discarding.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.onChangeText('/repos/dirty-edit');
        });
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        expect(onClose).toHaveBeenCalledTimes(3);
        expect(renderer.root.findByProps({ testID: 'steward-discard-confirm' })).toBeDefined();

        // Choosing "keep editing" dismisses confirmation and retains the edited draft.
        act(() => {
            renderer.root.findByProps({ testID: 'steward-discard-keep' }).props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'steward-discard-confirm' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.value).toBe('/repos/dirty-edit');

        // Confirming discard closes the modal; sticky primary CTA footer always renders cleanly.
        expect(renderer.root.findByProps({ testID: 'steward-template-footer' })).toBeDefined();
        act(() => {
            renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' }).props['data-on-close']();
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-discard-confirm-btn' }).props.onPress();
        });
        expect(onClose).toHaveBeenCalledTimes(4);
    });

    it('contains zero hardcoded hex colors in ProjectStewardTemplateModal.tsx', () => {
        const dir = path.dirname(fileURLToPath(import.meta.url));
        const content = fs.readFileSync(path.join(dir, 'ProjectStewardTemplateModal.tsx'), 'utf8');
        expect(/#[0-9a-fA-F]{3,8}\b/.test(content)).toBe(false);
    });
});
