import * as React from 'react';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import type { ReadingState } from '@/sync/localHistoryStore';

vi.mock('react-native', () => ({ View: 'View', useWindowDimensions: () => ({ height: 800 }) }));

it.each([[100, false], [1400, false], [100, true]] as const)
('restores a saved late-tool wire/block after a cold reload (group top=%s, user scroll=%s) and resumes capture', async (initialTop, fromUserScroll) => {
    // A fresh module instance has no in-memory work-group geometry cache.
    vi.resetModules();
    let { WorkGroupViewport, useWorkGroupViewportIdentity } = await import('./WorkGroupViewport.web');
    let { useTranscriptReading, TranscriptReadingContext, TranscriptReadingMarker } = await import('./transcriptReading');
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const messages = Array.from({ length: 300 }, (_, index) => ({ id: `replayed-${index}`, kind: 'agent-text',
        text: `Tool ${index}`, createdAt: index, localId: null })) as any;
    const group = { type: 'tool-group', id: 'expanded-tools', messages, hasRunning: false, hasPendingPermission: false } as any;
    let savedState: ReadingState | null = fromUserScroll ? null : { version: 1, anchorId: 'wire-200', anchorSeq: 200,
        anchorBlock: 'block-200', offset: 40, expandedGroupIds: ['expanded-tools'], followLatest: false };
    const save = vi.fn((state: ReadingState) => { savedState = state; });
    const adapter = { key: 'cold-reload-owner', read: async () => savedState, save,
        wireId: (id: string) => `wire-${id.split('-').at(-1)}`, wireSeq: (id: string) => Number(id.split('-').at(-1)),
        blockKey: (id: string) => `block-${id.split('-').at(-1)}` };
    let mainOffset = 0;
    const inner = { scrollTop: 0, isConnected: true, parentElement: null, matches: () => true,
        getBoundingClientRect: () => ({ top: initialTop - mainOffset, bottom: initialTop + 288 - mainOffset, height: 288 }) };
    const scrollToOffset = vi.fn(({ offset }: { offset: number }) => { mainOffset = offset; });
    const listRef = { current: { scrollToOffset, scrollToIndex: vi.fn() } };
    const viewportRef = { current: { getBoundingClientRect: () => ({ top: 0, bottom: 600, height: 600 }) } };
    let reading!: ReturnType<typeof useTranscriptReading>;
    let isAtLatest = fromUserScroll;
    let showEarlierSibling = fromUserScroll;
    let expand!: () => void;
    function OuterShell({ children }: { children: React.ReactNode }) { return <>{children}</>; }
    function ExpandedTools() {
        const identity = useWorkGroupViewportIdentity();
        return <WorkGroupViewport testID="cold-tools" items={messages as Array<{ id: string }>}
            getKey={message => identity.keyFor(message.id)} getReadingMessageIds={message => [message.id]}
            stateKeys={identity.stateKeys('tools', messages)} measurementScope={identity.ownerKey} accessibilityLabel="Tools"
            renderItem={message => <TranscriptReadingMarker messageId={message.id} depth={2}>
                {React.createElement('Tool', { id: message.id })}
            </TranscriptReadingMarker>} />;
    }
    function Harness() {
        const [expanded, setExpanded] = React.useState<string[]>([]);
        expand = () => setExpanded(['expanded-tools']);
        reading = useTranscriptReading({ adapter, items: [group], inverted: false, isAtLatest,
            expanded, restoreExpanded: setExpanded, externallyScheduled: true, synchronousAnchoring: true, listRef, viewportRef });
        return <TranscriptReadingContext.Provider value={reading.markers}>
            {showEarlierSibling ? <TranscriptReadingMarker messageId="earlier-0" depth={2}>
                {React.createElement('EarlierTool')}
            </TranscriptReadingMarker> : null}
            <TranscriptReadingMarker messageId="replayed-200"><OuterShell>{expanded.length ? <ExpandedTools /> : null}</OuterShell></TranscriptReadingMarker>
        </TranscriptReadingContext.Provider>;
    }
    let renderer: any;
    const rendererOptions = { createNodeMock: (element: any) => {
        if (element.props.testID === 'cold-tools') return inner;
        const child = element.props.children;
        if (child?.type === 'EarlierTool') return { isConnected: true, parentElement: null,
            getBoundingClientRect: () => ({ top: -mainOffset, bottom: 28 - mainOffset, height: 28 }) };
        if (child?.type === OuterShell) return { isConnected: true, parentElement: null,
            getBoundingClientRect: () => ({ top: initialTop - 24 - mainOffset, bottom: initialTop + 600 - mainOffset, height: 624 }) };
        if (child?.type !== 'Tool') return null;
        const index = Number(child.props.id.split('-').at(-1));
        return { isConnected: true, parentElement: inner, getBoundingClientRect: () => ({
            top: initialTop + index * 28 - inner.scrollTop - mainOffset,
            bottom: initialTop + 28 + index * 28 - inner.scrollTop - mainOffset, height: 28 }) };
    } };
    try {
        await act(async () => { renderer = TestRenderer.create(<Harness />, rendererOptions); });
        if (fromUserScroll) {
            await act(async () => expand());
            inner.scrollTop = 5600;
            const viewport = renderer.root.findAllByType('View').find((view: any) => view.props.testID === 'cold-tools');
            await act(async () => viewport.props.onScroll({ currentTarget: inner }));
            expect(savedState).toMatchObject({ anchorId: 'wire-200', anchorBlock: 'block-200', followLatest: false, offset: 100 });
            // Keep the earlier sibling mounted: passive outer settlement must
            // preserve the inner viewport's latest explicit reading ownership.
            // An outer layout scroll at the live edge is not a new user intent.
            reading.scroll(mainOffset, 0);
            await reading.capture();
            expect(savedState).toMatchObject({ anchorId: 'wire-200', anchorBlock: 'block-200', offset: 100, followLatest: false });
            act(() => renderer.unmount());
            renderer = null;
            inner.scrollTop = 0; mainOffset = 0; isAtLatest = false;
            vi.resetModules();
            ({ WorkGroupViewport, useWorkGroupViewportIdentity } = await import('./WorkGroupViewport.web'));
            ({ useTranscriptReading, TranscriptReadingContext, TranscriptReadingMarker } = await import('./transcriptReading'));
            await act(async () => { renderer = TestRenderer.create(<Harness />, rendererOptions); });
        }
        expect(renderer.root.findAllByType('Tool').some((tool: any) => tool.props.id === 'replayed-200')).toBe(true);
        expect(renderer.root.findAllByType('Tool').length).toBeLessThan(24);
        expect(inner.scrollTop).toBeGreaterThan(5000);
        await reading.capture();
        expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ anchorId: 'wire-200', anchorBlock: 'block-200',
            offset: fromUserScroll ? 100 : 40, followLatest: false }));
    } finally {
        if (renderer) act(() => renderer.unmount());
        delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
        vi.unstubAllGlobals();
    }
});
