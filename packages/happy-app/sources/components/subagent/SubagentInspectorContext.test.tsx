import * as React from 'react';
import { act } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import {
    SubagentInspectorContextValue,
    SubagentInspectorProvider,
    useSubagentInspector,
} from './SubagentInspectorContext';

// react-test-renderer does not publish TypeScript declarations with the package.
// @ts-expect-error The test only needs the small create/update/unmount surface below.
import TestRenderer from 'react-test-renderer';

describe('SubagentInspectorProvider', () => {
    beforeAll(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it('opens, replaces, closes, and clears selection when the session changes', () => {
        let inspector!: SubagentInspectorContextValue;

        function Probe() {
            const value = useSubagentInspector();
            if (!value) throw new Error('Subagent inspector provider is missing');
            inspector = value;
            return null;
        }

        const renderProvider = (sessionId: string) => (
            <SubagentInspectorProvider sessionId={sessionId}>
                <Probe />
            </SubagentInspectorProvider>
        );

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(renderProvider('session-one'));
        });
        expect(inspector.selection).toBeNull();

        act(() => inspector.open({
            id: 'agent-one',
            title: 'Implementation agent',
            status: 'running',
        }));
        expect(inspector.selection).toEqual({
            id: 'agent-one',
            title: 'Implementation agent',
            status: 'running',
        });

        act(() => inspector.open({
            id: 'agent-two',
            title: null,
            status: 'completed',
        }));
        expect(inspector.selection?.id).toBe('agent-two');

        act(() => inspector.close());
        expect(inspector.selection).toBeNull();

        act(() => inspector.open({
            id: 'agent-three',
            title: 'Reviewer',
            status: 'failed',
        }));
        act(() => renderer.update(renderProvider('session-two')));
        expect(inspector.selection).toBeNull();

        act(() => renderer.unmount());
    });

    it('keeps unsaved role edits and selected result versions across panel closes but scopes them to the session', () => {
        let inspector!: SubagentInspectorContextValue;
        function Probe() { inspector = useSubagentInspector()!; return null; }
        const render = (sessionId: string) => <SubagentInspectorProvider sessionId={sessionId}><Probe /></SubagentInspectorProvider>;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render('parent-a')); });
        const draft = { id: 'role-a', name: 'Unsaved role', description: 'Keep my edited purpose', agent: 'antigravity' as const, model: 'exact-code', autoDelegate: true };
        inspector.roleDrafts!.current.set('role-a', draft);
        inspector.taskViews!.current.set('task-a', { tab: 'result', version: 2 });
        act(() => inspector.open({ kind: 'agent-roles', id: 'agent-roles', title: 'Assistants', status: 'completed' }));
        act(() => inspector.close());
        expect(inspector.roleDrafts!.current.get('role-a')).toEqual(draft);
        expect(inspector.taskViews!.current.get('task-a')).toEqual({ tab: 'result', version: 2 });
        act(() => renderer.update(render('parent-b')));
        expect(inspector.roleDrafts!.current.size).toBe(0);
        expect(inspector.taskViews!.current.size).toBe(0);
        act(() => renderer.unmount());
    });

    it('routes native and delegated-task opens to the registered split bridge while keeping role panels in the drawer', () => {
        let inspector!: SubagentInspectorContextValue;
        function Probe() { inspector = useSubagentInspector()!; return null; }
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SubagentInspectorProvider sessionId="parent-split"><Probe /></SubagentInspectorProvider>); });

        const routed: string[] = [];
        const tiled: string[][] = [];
        act(() => inspector.setSplitBridge!({
            open: (sel) => {
                if (sel.kind === 'agent-roles' || sel.kind === 'role-detail') return false;
                routed.push(`${sel.kind ?? 'native'}:${sel.id}`);
                return true;
            },
            openAll: (items) => {
                tiled.push(items.map(item => `${item.kind ?? 'native'}:${item.id}`));
                return true;
            },
            openSplitKeys: new Set(['delegated-task:t-1']),
            focusedSplitKey: 'delegated-task:t-1',
        }));

        act(() => inspector.open({ kind: 'delegated-task', id: 't-1', title: 'Review', status: 'running' }));
        expect(routed).toEqual(['delegated-task:t-1']);
        expect(inspector.selection).toBeNull();
        expect(inspector.openSplitKeys?.has('delegated-task:t-1')).toBe(true);
        expect(inspector.focusedSplitKey).toBe('delegated-task:t-1');

        act(() => inspector.openAll!([
            { kind: 'delegated-task', id: 't-1', title: 'Review 1', status: 'running' },
            { kind: 'delegated-task', id: 't-2', title: 'Review 2', status: 'running' },
        ]));
        expect(tiled).toEqual([['delegated-task:t-1', 'delegated-task:t-2']]);

        // Role settings still open in drawer selection
        act(() => inspector.open({ kind: 'agent-roles', id: 'agent-roles', title: 'Roles', status: 'completed' }));
        expect(inspector.selection?.kind).toBe('agent-roles');

        act(() => renderer.unmount());
    });
});
