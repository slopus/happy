import * as React from 'react';
import { act } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message, ToolCallMessage } from '@/sync/typesMessage';
import { SubagentInspectorProvider, useSubagentInspector } from './subagent/SubagentInspectorContext';
import { ConversationActivityStrip } from './ConversationActivityStrip';
import { SubagentActivityGroup } from './subagent/SubagentActivityGroup';
import { BrowserProgressContext } from './BrowserProgressContext';
import { getBrowserStepRuns } from './rightPanel/browserStepRunsModel';

// react-test-renderer does not publish TypeScript declarations with the package.
// @ts-expect-error The test only needs the small create/unmount surface below.
import TestRenderer from 'react-test-renderer';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (options: any) => options.web ?? options.default },
    ActivityIndicator: 'ActivityIndicator',
    Pressable: 'Pressable',
    Text: 'Text',
    View: 'View',
    Image: 'Image',
    useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock('./WorkGroupViewport', () => import('./WorkGroupViewport.web'));
vi.mock('./codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('@/components/mascots', () => ({
    getMascotImage: (id: string) => ({ uri: `mascot://${id}` }),
    getStewardMascotImage: () => ({ uri: 'mascot://paws-steward' }),
}));
vi.mock('./rightPanel/BrowserStepsPopover', () => ({ BrowserStepsPopover: 'BrowserStepsPopover' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: unknown) => typeof factory === 'function'
            ? (factory as (theme: object) => object)({
                colors: {
                    success: '#00ff00',
                    box: { error: { background: '#330000', border: '#aa0000', text: '#ff7777' } },
                    surfaceHigh: '#222222',
                    surfaceHighest: '#333333',
                    surface: '#191919',
                    surfacePressed: '#222222',
                    surfaceSelected: '#333333',
                    divider: '#444444',
                    textLink: '#88bbff',
                    shadow: { color: '#000000', opacity: 0.1 },
                    text: '#ffffff',
                    textDestructive: '#ff0000',
                    textSecondary: '#aaaaaa',
                    warning: '#ffaa00',
                },
            })
            : factory,
    },
    useUnistyles: () => ({
        theme: { colors: {
            divider: '#444444',
            surfaceHigh: '#222222',
            success: '#00ff00',
            textDestructive: '#ff0000',
            textSecondary: '#aaaaaa',
            warning: '#ffaa00',
        } },
    }),
}));
vi.mock('@/text', () => ({
    t: (key: string, values?: { title?: string }) => values?.title ? `${key}:${values.title}` : key,
}));

function toolMessage(id: string, name: string, input: Record<string, unknown>, children: Message[] = []): ToolCallMessage {
    return {
        kind: 'tool-call',
        id,
        localId: null,
        createdAt: Number(id),
        tool: {
            name,
            input,
            state: 'completed',
            createdAt: Number(id),
            startedAt: Number(id),
            completedAt: Number(id),
            description: null,
        },
        children,
    };
}

describe('ConversationActivityStrip', () => {
    function expectNaturalFlow(node: any) {
        const style = Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
        expect(node.props.onScroll).toBeUndefined();
        expect(node.props.dataSet?.transcriptInnerScroll).toBeUndefined();
        expect(style.height).toBeUndefined();
        expect(style.maxHeight).toBeUndefined();
        expect(style.overflowY).toBeUndefined();
    }

    it('shows all expanded subagent summaries without an inner scroll and can open a later agent', () => {
        const activities = Array.from({ length: 300 }, (_, index) => ({ kind: 'subagent', id: `agent-${index}`,
            title: `Agent ${index}`, status: 'completed', depth: 0, order: index, updatedAt: 1, startedAt: 0, completedAt: 1 })) as any;
        const onOpen = vi.fn();
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SubagentActivityGroup activities={activities} selectedId="agent-290" onOpen={onOpen} />); });
        const rows = () => renderer.root.findAllByType('Pressable').filter((node: any) => node.props.testID?.startsWith('activity-subagent-'));
        expect(rows()).toHaveLength(300);
        const viewport = renderer.root.findAllByType('View').find((node: any) => node.props.testID === 'subagent-activity-list');
        expectNaturalFlow(viewport);
        const selected = rows().find((node: any) => node.props.testID === 'activity-subagent-agent-290');
        expect(selected.props.accessibilityState.expanded).toBe(true);
        act(() => selected.props.onPress());
        expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'agent-290' }));
        act(() => renderer.unmount());
    });
    it('shows every Skill summary in the main transcript flow', () => {
        const messages = Array.from({ length: 300 }, (_, index) => toolMessage(String(index + 1), 'Skill', { skill: `skill-${index}` }));
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={messages} />); });
        expect(renderer.root.findAllByType('View').filter((node: any) => node.props.testID?.startsWith('activity-skill-'))).toHaveLength(300);
        const viewport = renderer.root.findAllByType('View').find((node: any) => node.props.testID === 'conversation-activities-content');
        expectNaturalFlow(viewport);
        expect(renderer.root.findAllByType('View').some((node: any) => node.props.testID === 'activity-skill-skill-290')).toBe(true);
        act(() => renderer.unmount());
    });
    it('keeps mixed Skills and three subagents fully visible without either nested scroll owner', () => {
        const messages = [
            toolMessage('1', 'Skill', { skill: 'happy-visual-workflow' }),
            toolMessage('2', 'Skill', { skill: 'dev' }),
            ...['audit', 'translator', 'review'].map((id, index) => toolMessage(String(index + 3), 'Agent', {
                sessionSubagent: id, description: `${id} task`,
            })),
        ];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={messages} />); });
        for (const testID of ['conversation-activities-content', 'subagent-activity-list']) {
            expectNaturalFlow(renderer.root.findAllByType('View').find((node: any) => node.props.testID === testID));
        }
        expect(renderer.root.findAllByType('View').filter((node: any) => node.props.testID?.startsWith('activity-skill-'))).toHaveLength(2);
        for (const id of ['audit', 'translator', 'review']) {
            expect(renderer.root.findByProps({ testID: `activity-subagent-${id}` })).toBeDefined();
        }
        act(() => renderer.unmount());
    });
    it('keeps a stable reading marker when older activities change the display order', () => {
        const skill = toolMessage('2', 'Skill', { skill: 'ego-browser' });
        const older = toolMessage('1', 'Skill', { skill: 'systematic-debugging' });
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={[skill]} />); });
        const anchor = () => renderer.root.findByProps({ testID: 'activity-skill-ego-browser' }).props.dataSet.transcriptActivity;
        const before = anchor();
        expect(before).toContain('skill');
        act(() => renderer.update(<ConversationActivityStrip messages={[older, skill]} />));
        expect(anchor()).toBe(before);
        expect(renderer.root.findAll((node: any) => node.props.testID?.startsWith('activity-skill-'))).toHaveLength(2);
        act(() => renderer.unmount());
    });
    it('keeps an open Skill preview mounted when older history changes its sorting position', () => {
        const skill = toolMessage('2', 'Skill', { skill: 'ego-browser' });
        const frame = toolMessage('3', 'file', { source: 'browser_step', ref: 'attachment://3', name: '3.png',
            browserStep: { label: 'Verified', runId: 'stable-run', skillName: 'ego-browser' } });
        const older = toolMessage('1', 'Skill', { skill: 'systematic-debugging' });
        const runs = getBrowserStepRuns([skill, frame]);
        const render = (messages: Message[]) => <BrowserProgressContext.Provider value={{ sessionId: 'stable-session', runs }}>
            <ConversationActivityStrip messages={messages} />
        </BrowserProgressContext.Provider>;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render([skill])); });
        act(() => renderer.root.findByProps({ testID: 'browser-progress-trigger-stable-run' }).props.onPress());
        expect(renderer.root.findAllByType('BrowserStepsPopover')).toHaveLength(1);
        act(() => renderer.update(render([older, skill])));
        expect(renderer.root.findAllByType('BrowserStepsPopover')).toHaveLength(1);
        act(() => renderer.unmount());
    });

    it('opens each repeated Ego invocation from the inline Skills row and receives later frames', () => {
        const first = toolMessage('1', 'Skill', { skill: 'ego-browser' });
        const second = toolMessage('3', 'Skill', { skillNames: ['ego-browser'] });
        const frame = (id: string, runId: string) => toolMessage(id, 'file', {
            source: 'browser_step', ref: `attachment://${id}`, name: `${id}.png`,
            browserStep: { label: `Verified ${id}`, runId, skillName: 'ego-browser' },
        });
        const messages = [first, frame('2', 'run-a'), second, frame('4', 'run-b')];
        let renderer: any;
        const render = (all: Message[], sessionId = 's1') => <BrowserProgressContext.Provider value={{ sessionId, runs: getBrowserStepRuns(all) }}>
            <ConversationActivityStrip messages={[first, second]} />
        </BrowserProgressContext.Provider>;
        act(() => { renderer = TestRenderer.create(render(messages)); });
        const row = renderer.root.findByProps({ testID: 'activity-skill-ego-browser' });
        expect(row.findAllByType('Pressable')).toHaveLength(2);
        act(() => renderer.root.findByProps({ testID: 'browser-progress-trigger-run-a' }).props.onPress());
        expect(renderer.root.findByType('BrowserStepsPopover').props.steps.map((s: any) => s.id)).toEqual(['2']);
        act(() => renderer.update(render([...messages, frame('5', 'run-a')])));
        expect(renderer.root.findByType('BrowserStepsPopover').props.steps.map((s: any) => s.id)).toEqual(['2', '5']);
        act(() => renderer.root.findByType('BrowserStepsPopover').props.onClose());
        expect(renderer.root.findAllByType('BrowserStepsPopover')).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'browser-progress-trigger-run-b' }).props.onPress());
        expect(renderer.root.findByType('BrowserStepsPopover').props.steps.map((s: any) => s.id)).toEqual(['4']);
        act(() => renderer.update(render(messages, 's2')));
        expect(renderer.root.findAllByType('BrowserStepsPopover')).toHaveLength(0);
        act(() => renderer.unmount());
    });
    beforeAll(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it('opens subagent rows as accessible buttons while leaving Skill rows static', () => {
        let selectedId: string | null = null;
        function SelectionProbe() {
            selectedId = useSubagentInspector()?.selection?.id ?? null;
            return null;
        }

        const messages = [
            toolMessage('1', 'Skill', { skillName: 'tdd' }),
            toolMessage('2', 'Agent', {
                sessionSubagent: 'agent-one',
                description: 'Implementation agent',
            }),
        ];
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SubagentInspectorProvider sessionId="session-one">
                    <ConversationActivityStrip messages={messages} />
                    <SelectionProbe />
                </SubagentInspectorProvider>,
            );
        });

        const skillRow = renderer.root.findByProps({ testID: 'activity-skill-tdd' });
        expect(skillRow.type).toBe('View');
        expect(skillRow.props.onPress).toBeUndefined();

        let subagentRow = renderer.root.findByProps({ testID: 'activity-subagent-agent-one' });
        expect(subagentRow.type).toBe('Pressable');
        expect(subagentRow.props.accessibilityRole).toBe('button');
        expect(subagentRow.props.accessibilityLabel).toBe('toolGroup.openSubagentDetails:Implementation agent');
        expect(subagentRow.props.accessibilityState).toEqual({ expanded: false });
        expect(subagentRow.props['aria-expanded']).toBe(false);
        expect(subagentRow.props.style({ pressed: false })).toContainEqual(
            expect.objectContaining({ flexDirection: 'row', alignItems: 'center' }),
        );

        act(() => subagentRow.props.onPress());
        expect(selectedId).toBe('agent-one');
        subagentRow = renderer.root.findByProps({ testID: 'activity-subagent-agent-one' });
        expect(subagentRow.props.accessibilityState).toEqual({ expanded: true });

        act(() => renderer.unmount());
    });

    it('keeps one subagent group collapsed when history and new agents arrive', () => {
        const first = toolMessage('2', 'Agent', { sessionSubagent: 'first', description: 'First task' });
        const second = toolMessage('4', 'Agent', { sessionSubagent: 'second', description: 'Second task' });
        const messages = [toolMessage('1', 'Skill', { skill: 'design' }), first,
            toolMessage('3', 'Skill', { skill: 'review' }), second];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={messages} />); });
        expect(renderer.root.findAllByProps({ testID: 'subagent-activity-group' })).toHaveLength(1);
        const anchor = renderer.root.findByProps({ testID: 'activity-subagent-first' }).props.dataSet.transcriptActivity;
        act(() => renderer.root.findByProps({ testID: 'subagent-activity-group-toggle' }).props.onPress());
        act(() => renderer.update(<ConversationActivityStrip messages={[
            toolMessage('0', 'Skill', { skill: 'older-history' }), ...messages,
            toolMessage('5', 'Agent', { sessionSubagent: 'third', description: 'Third task' }),
        ]} />));
        expect(renderer.root.findByProps({ testID: 'subagent-activity-group-toggle' }).props['aria-expanded']).toBe(false);
        expect(renderer.root.findAllByProps({ testID: 'activity-subagent-first' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'subagent-activity-group-toggle' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'activity-subagent-first' }).props.dataSet.transcriptActivity).toBe(anchor);
        expect(renderer.root.findAllByProps({ testID: 'activity-subagent-third' })).toHaveLength(1);
        act(() => renderer.unmount());
    });

    it('displays an actual child command and keeps readonly rows readable', () => {
        const child = toolMessage('2', 'Bash', { command: 'pnpm --filter happy-app test' });
        const agent = toolMessage('1', 'Agent', { sessionSubagent: 'check', description: 'Check implementation' }, [child]);
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={[agent]} />); });
        const row = renderer.root.findByProps({ testID: 'activity-subagent-check' });
        expect(row.type).toBe('View');
        expect(row.props.onPress).toBeUndefined();
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('pnpm --filter happy-app test');
        act(() => renderer.unmount());
    });

    it('updates a running elapsed time and freezes it at the lifecycle completion', () => {
        vi.useFakeTimers();
        vi.setSystemTime(8000);
        const agent = toolMessage('1000', 'Agent', { sessionSubagent: 'clock', description: 'Timed task' });
        agent.tool.state = 'running'; agent.tool.completedAt = null;
        let renderer: any;
        try {
            act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={[agent]} />); });
            const time = () => renderer.root.findByProps({ testID: 'activity-subagent-duration-clock' }).children.join('');
            expect(time()).toBe('7s');
            act(() => vi.advanceTimersByTime(2000));
            expect(time()).toBe('9s');
            const completed: Message = { kind: 'agent-event', id: 'clock-end', createdAt: 10500,
                event: { type: 'subagent-status', subagent: 'clock', status: 'completed' } };
            act(() => renderer.update(<ConversationActivityStrip messages={[agent, completed]} />));
            expect(time()).toBe('9s');
            expect(vi.getTimerCount()).toBe(0);
            act(() => vi.advanceTimersByTime(10000));
            expect(time()).toBe('9s');
        } finally {
            if (renderer) act(() => renderer.unmount());
            vi.useRealTimers();
        }
    });

    it('shows a failed Skill summary and expands its diagnostic detail', () => {
        const failedSkill = toolMessage('1', 'Skill', { skillName: 'gpt-image-2' });
        failedSkill.tool.state = 'error';
        failedSkill.tool.failure = {
            summary: 'Skill file was not found.',
            detail: 'sed: /plugins/gpt-image-2/SKILL.md: No such file or directory',
        };

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ConversationActivityStrip messages={[failedSkill]} />);
        });

        let skillRow = renderer.root.findByProps({ testID: 'activity-skill-gpt-image-2' });
        expect(skillRow.type).toBe('Pressable');
        expect(skillRow.props.accessibilityLabel).toBe('toolGroup.openSkillDetails:gpt-image-2');
        expect(skillRow.props.accessibilityState).toEqual({ expanded: false });
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join('')))
            .toContain('Skill file was not found.');
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join('')))
            .not.toContain('sed: /plugins/gpt-image-2/SKILL.md: No such file or directory');

        act(() => skillRow.props.onPress());
        skillRow = renderer.root.findByProps({ testID: 'activity-skill-gpt-image-2' });
        expect(skillRow.props.accessibilityLabel).toBe('toolGroup.closeSkillDetails:gpt-image-2');
        expect(skillRow.props.accessibilityState).toEqual({ expanded: true });
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join('')))
            .toContain('sed: /plugins/gpt-image-2/SKILL.md: No such file or directory');

        act(() => renderer.unmount());
    });

    it('labels a failed batch once and shows its actionable diagnostic', () => {
        const batch = toolMessage('1', 'Skill', { skillNames: ['dev', 'workflow'] });
        batch.tool.state = 'error';
        batch.tool.result = '---\nname: dev\n---\nsed: /skills/workflow/SKILL.md: No such file or directory';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ConversationActivityStrip messages={[batch]} />); });
        const texts = renderer.root.findAllByType('Text').map((node: any) => node.children.join(''));
        expect(texts.filter((text: string) => text === 'toolGroup.skillBatchLabel')).toHaveLength(1);
        expect(texts).toContain('dev, workflow');
        expect(texts).toContain('sed: /skills/workflow/SKILL.md: No such file or directory');
        expect(renderer.root.findAllByProps({ testID: 'activity-skill-dev' })).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('keeps summary-only failed Skills non-interactive', () => {
        const failedSkill = toolMessage('1', 'Skill', { skillName: 'gpt-image-2' });
        failedSkill.tool.state = 'error';
        failedSkill.tool.failure = { summary: 'Skill file was not found.' };

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ConversationActivityStrip messages={[failedSkill]} />);
        });

        const skillRow = renderer.root.findByProps({ testID: 'activity-skill-gpt-image-2' });
        expect(skillRow.type).toBe('View');
        expect(skillRow.props.onPress).toBeUndefined();
        expect(renderer.root.findAllByType('Ionicons').map((node: any) => node.props.name))
            .not.toContain('chevron-down');

        act(() => renderer.unmount());
    });

    it('keeps failed Skills without diagnostics non-interactive', () => {
        const failedSkill = toolMessage('1', 'Skill', { skillName: 'gpt-image-2' });
        failedSkill.tool.state = 'error';

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ConversationActivityStrip messages={[failedSkill]} />);
        });

        const skillRow = renderer.root.findByProps({ testID: 'activity-skill-gpt-image-2' });
        expect(skillRow.type).toBe('View');
        expect(skillRow.props.onPress).toBeUndefined();
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join('')))
            .toContain('toolGroup.skillFailureNoDetails');

        act(() => renderer.unmount());
    });

    it('renders Tile right button for multi-subagent groups and marks open split subagents without collapsing on tile click', () => {
        const onTileAll = vi.fn();
        const activities = [
            { kind: 'subagent' as const, id: 'sub-a', title: 'Reviewer A', status: 'running' as const, currentAction: 'rg src', updatedAt: 1000, order: 0, depth: 0, provider: 'codex' },
            { kind: 'subagent' as const, id: 'sub-b', title: 'Reviewer B', status: 'completed' as const, currentAction: null, updatedAt: 2000, order: 1, depth: 0, provider: 'claude' },
        ];
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SubagentActivityGroup
                    activities={activities}
                    openIds={new Set(['sub-a'])}
                    focusedId="sub-a"
                    onOpen={vi.fn()}
                    onTileAll={onTileAll}
                />,
            );
        });

        expect(renderer.root.findByProps({ testID: 'activity-subagent-open-sub-a' })).toBeDefined();
        expect(renderer.root.findAllByProps({ testID: 'activity-subagent-open-sub-b' })).toHaveLength(0);

        const tileBtn = renderer.root.findByProps({ testID: 'subagent-activity-group-tile' });
        act(() => tileBtn.props.onPress());
        expect(onTileAll).toHaveBeenCalledTimes(1);
        // Group stays expanded after clicking Tile right
        expect(renderer.root.findByProps({ testID: 'subagent-activity-list' })).toBeDefined();

        // Single-activity group hides Tile right button
        act(() => {
            renderer.update(
                <SubagentActivityGroup
                    activities={[activities[0]]}
                    onOpen={vi.fn()}
                    onTileAll={onTileAll}
                />,
            );
        });
        expect(renderer.root.findAllByProps({ testID: 'subagent-activity-group-tile' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('renders StewardBotAvatar instead of CodingAgentIcon when activity specifies botAvatar', () => {
        const activities = [
            {
                kind: 'subagent' as const,
                id: 'bot-task-1',
                title: '制作短视频',
                status: 'running' as const,
                currentAction: 'v1/3 · Jacky 视频工作室',
                updatedAt: 1000,
                order: 0,
                depth: 0,
                provider: 'antigravity',
                botAvatar: 'creator' as const,
            },
            {
                kind: 'subagent' as const,
                id: 'plain-task-1',
                title: 'Code Review',
                status: 'running' as const,
                currentAction: 'codex',
                updatedAt: 1100,
                order: 1,
                depth: 0,
                provider: 'codex',
            },
        ];
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<SubagentActivityGroup activities={activities} onOpen={vi.fn()} />);
        });

        expect(renderer.root.findByProps({ testID: 'activity-subagent-header-bot-avatar-bot-task-1' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'activity-subagent-bot-avatar-bot-task-1' })).toBeDefined();
        // Plain task still uses CodingAgentIcon (rendered in both header stack and row)
        const codingIcons = renderer.root.findAllByType('CodingAgentIcon');
        expect(codingIcons).toHaveLength(2);
        expect(codingIcons.every((node: any) => node.props.agent === 'codex')).toBe(true);

        act(() => renderer.unmount());
    });
});
