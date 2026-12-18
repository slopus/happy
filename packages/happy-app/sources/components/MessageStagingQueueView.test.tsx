import * as React from 'react';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { MessageStagingQueueView } from './MessageStagingQueueView';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({ StyleSheet: { create: (f: any) => f({ colors: {} }) }, useUnistyles: () => ({ theme: { colors: {} } }) }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('./SubmittedAttachmentPreview', () => ({ SubmittedAttachmentPreview: 'SubmittedAttachmentPreview' }));

it.each(['completed', 'running', 'permission_required'] as const)('retains a disconnected %s queue without offering an interruption', state => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView messages={[{ id: 'm', sessionId: 's', text: 'queued', modeMeta: {}, status: 'queued' }]} session={{ connected: false, state }} onEdit={vi.fn()} onSteer={vi.fn()} onRemove={vi.fn()} />); });
    const text = renderer.root.findAllByType('Text').map((node: any) => node.props.children);
    expect(text).toContain('messageQueue.waitingForConnection');
    expect(text).not.toContain('messageQueue.hint');
    expect(text).not.toContain('messageQueue.steerUnavailable');
    expect(text).not.toContain('messageQueue.steerDuringTurn');
    expect(renderer.root.findAllByType('Pressable')[0].props.disabled).toBe(true);
    act(() => renderer.unmount());
});

it('shows sending text together with its attachment previews while the transfer is pending', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const images: any[] = [{ id: 'one', name: 'photo.png', uri: 'file:///photo.png', width: 100, height: 100, size: 10, mimeType: 'image/png' }];
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView messages={[{ id: 'm', sessionId: 's', text: 'hello', attachments: images, modeMeta: {}, status: 'sending' }]} session={{ connected: true, state: 'idle' }} onEdit={vi.fn()} onSteer={vi.fn()} onRemove={vi.fn()} />); });
    expect(renderer.root.findByType('SubmittedAttachmentPreview').props.images).toEqual(images);
    expect(renderer.root.findAllByType('Text').some((n: any) => n.props.children === 'hello')).toBe(true);
    act(() => renderer.unmount());
});

it('marks restored expired attachments for reselection and disables sending', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView messages={[{ id: 'm', sessionId: 's', text: 'hello', attachments: [{ id: 'f', uri: 'blob:expired', name: 'a.txt', size: 1, width: 0, height: 0, mimeType: 'text/plain', kind: 'file' }], attachmentsExpired: true, modeMeta: {}, status: 'failed' }]} session={{ connected: true, state: 'idle' }} onEdit={vi.fn()} onSteer={vi.fn()} onRemove={vi.fn()} />); });
    expect(renderer.root.findAllByType('SubmittedAttachmentPreview')).toHaveLength(0);
    expect(renderer.root.findAllByType('Text').some((n: any) => JSON.stringify(n.props.children).includes('messageQueue.attachmentsExpired'))).toBe(true);
    expect(renderer.root.findAllByType('Pressable')[0].props.disabled).toBe(true);
    act(() => renderer.unmount());
});

it('shows annotation display text instead of an empty draft or private model context', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView messages={[{ id: 'm', sessionId: 's', text: 'private-baseline', draftText: '', displayText: 'doc.md: Rewrite this passage', modeMeta: {}, status: 'queued' }]} session={{ connected: true, state: 'idle' }} onEdit={vi.fn()} onSteer={vi.fn()} onRemove={vi.fn()} />); });
    const text = renderer.root.findAllByType('Text').map((n: any) => n.props.children);
    expect(text).toContain('doc.md: Rewrite this passage');
    expect(text).not.toContain('private-baseline');
    act(() => renderer.unmount());
});

it('preserves healthy recovered image previews while identifying a different missing attachment', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const healthy = { id: 'good', uri: 'blob:restored', name: 'good.png', size: 1, width: 1, height: 1, mimeType: 'image/png' };
    const missing = { ...healthy, id: 'missing', uri: 'blob:gone', name: 'missing.png' };
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView messages={[{ id: 'm', sessionId: 's', text: 'both images', attachments: [healthy, missing], attachmentsExpired: true, expiredAttachmentIds: ['missing'], modeMeta: {}, status: 'failed' }]} session={{ connected: true, state: 'idle' }} onEdit={vi.fn()} onSteer={vi.fn()} onRemove={vi.fn()} />); });
    expect(renderer.root.findByType('SubmittedAttachmentPreview').props.images).toEqual([healthy]);
    const warnings = renderer.root.findAllByType('Text').map((n: any) => JSON.stringify(n.props.children)).join('\n');
    expect(warnings).toContain('missing.png');
    expect(warnings).not.toContain('good.png');
    expect(renderer.root.findAllByType('Pressable')[0].props.disabled).toBe(true);
    act(() => renderer.unmount());
});

it('does not offer Send now for a historical source using the active target state, while retaining edit and delete', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const original = { id: 'historical', sessionId: 'old-source', text: 'original body', draftText: 'editable draft', modeMeta: {}, status: 'failed' as const };
    const onSteer = vi.fn(), onEdit = vi.fn(), onRemove = vi.fn();
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<MessageStagingQueueView executionSessionId="active-target" messages={[original]} session={{ connected: true, state: 'idle' }} onEdit={onEdit} onSteer={onSteer} onRemove={onRemove} />); });
    const actions = renderer.root.findAllByType('Pressable');
    expect(actions[0].props.disabled).toBe(true);
    act(() => actions[0].props.onPress());
    expect(onSteer).not.toHaveBeenCalled();
    act(() => actions.find((node: any) => node.props.accessibilityLabel === 'messageQueue.edit').props.onPress());
    expect(onEdit).toHaveBeenCalledWith(original);
    act(() => actions.find((node: any) => node.props.accessibilityLabel === 'common.delete').props.onPress());
    expect(onRemove).toHaveBeenCalledWith('historical');
    act(() => renderer.unmount());
});

it('shows agent-specific unsupported copy instead of CLI update prompt when the agent does not support steering', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    act(() => {
        renderer = TestRenderer.create(
            <MessageStagingQueueView
                messages={[{ id: 'm', sessionId: 's', text: 'queued', modeMeta: {}, status: 'queued' }]}
                session={{ connected: true, state: 'running', supportsSteer: false, steerCapableAgent: false, turnId: 'turn-1' }}
                onEdit={vi.fn()}
                onSteer={vi.fn()}
                onRemove={vi.fn()}
            />,
        );
    });
    const text = renderer.root.findAllByType('Text').map((node: any) => node.props.children);
    expect(text).toContain('messageQueue.steerUnsupportedByAgent');
    expect(text).not.toContain('messageQueue.steerUnavailable');
    expect(renderer.root.findAllByType('Pressable')[0].props.disabled).toBe(true);
    act(() => renderer.unmount());
});

it('disables steering and explains why when waiting on a permission prompt for Antigravity', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    act(() => {
        renderer = TestRenderer.create(
            <MessageStagingQueueView
                messages={[{ id: 'm', sessionId: 's', text: '106083', modeMeta: {}, status: 'queued' }]}
                session={{ connected: true, state: 'permission_required', supportsSteer: true, steerCapableAgent: true, steerBlockedByPermission: true, turnId: 'turn-1' }}
                onEdit={vi.fn()}
                onSteer={vi.fn()}
                onRemove={vi.fn()}
            />,
        );
    });
    const text = renderer.root.findAllByType('Text').map((node: any) => node.props.children);
    expect(text).toContain('messageQueue.steerBlockedByPermission');
    expect(renderer.root.findAllByType('Pressable')[0].props.disabled).toBe(true);
    act(() => renderer.unmount());
});
