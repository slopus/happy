import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { ConversationActivityStrip } from '@/components/ConversationActivityStrip';
import { SubagentInspectorProvider, useSubagentInspector } from '@/components/subagent/SubagentInspectorContext';
import { appThemes } from '@/themePacks';
import type { Message, ToolCallMessage } from '@/sync/typesMessage';

const theme = appThemes.ginghamDark;
const sessionId = 'activity-natural-flow-synthetic';
const baseTime = 1_700_000_000_000;

function tool(id: string, order: number, name: string, input: Record<string, unknown>, children: Message[] = []): ToolCallMessage {
    const createdAt = baseTime + order * 1_000;
    return { kind: 'tool-call', id, localId: null, createdAt, children,
        tool: { name, input, state: 'completed', createdAt, startedAt: createdAt,
            completedAt: createdAt + 600_000, description: null } };
}

function agent(id: string, order: number, command: string): ToolCallMessage {
    return tool(`spawn-${id}`, order, 'Agent', { sessionSubagent: id, description: `/root/${id}` }, [
        tool(`command-${id}`, order + 1, 'Bash', { command }),
    ]);
}

const initialMessages: Message[] = [
    tool('skills-1', 1, 'Skill', { skillNames: ['happy-visual-workflow', 'happy-app-experience', 'clear-and-brief-output'] }),
    tool('skills-2', 2, 'Skill', { skillNames: ['android-ops', 'dev'] }),
    agent('relay_path_audit', 3, "pnpm --filter happy-app exec vitest run sources/hooks/useReplyRelayDraft.test.tsx"),
    agent('i18n_translator', 5, 'git diff --check -- packages/happy-app/sources/components/MessageView.forkActions.test.tsx'),
    agent('relay_review', 7, 'pnpm --filter happy-app typecheck'),
];
const olderSkill = tool('skills-older', 0, 'Skill', { skill: 'systematic-debugging' });
const fourthAgent = agent('history_followup', 9, 'pnpm --filter happy-app exec vitest run sources/components/ConversationActivityStrip.test.tsx');

const buttonStyle: React.CSSProperties = {
    padding: '6px 10px', borderRadius: 7, border: `1px solid ${theme.colors.divider}`,
    color: theme.colors.text, background: theme.colors.surfacePressed, fontSize: 12,
};

function InspectorSelectionProbe() {
    const inspector = useSubagentInspector();
    const selected = inspector?.selection;
    return <footer data-testid="fixture-inspector-probe" style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', minWidth: 0,
        border: `1px solid ${theme.colors.divider}`, borderRadius: 8, background: theme.colors.surface,
    }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
            <div style={{ color: theme.colors.textSecondary }}>详情入口探针（非真实详情面板）</div>
            <output data-testid="fixture-inspector-selection" data-selected-id={selected?.id ?? ''} aria-live="polite"
                style={{ display: 'block', overflowWrap: 'anywhere' }}>{selected?.title ?? '未选择子代理'}</output>
        </div>
        <button data-testid="fixture-inspector-close" type="button" disabled={!selected}
            onClick={() => inspector?.close()} style={buttonStyle}>关闭选择</button>
    </footer>;
}

function ChatParagraph({ id, children }: React.PropsWithChildren<{ id: string }>) {
    return <p data-testid={id} style={{ margin: '0 16px 18px', padding: '14px 0', lineHeight: 1.8,
        color: theme.colors.textSecondary, fontSize: 14 }}>{children}</p>;
}

function App() {
    const [historyInserted, setHistoryInserted] = React.useState(false);
    const messages = historyInserted ? [olderSkill, ...initialMessages, fourthAgent] : initialMessages;
    return <SubagentInspectorProvider sessionId={sessionId}>
        <div data-testid="fixture-shell" style={{ height: '100dvh', maxWidth: 1120, margin: '0 auto', padding: 12,
            display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr) auto', gap: 10,
            color: theme.colors.text, background: theme.colors.groupped.background }}>
            <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div>
                    <h1 style={{ fontSize: 16, margin: '0 0 3px' }}>Skills 与子代理 · 自然流</h1>
                    <div style={{ fontSize: 11, color: theme.colors.textSecondary }}>受控组件回归 · 合成记录 · ginghamDark</div>
                </div>
                <button data-testid="fixture-insert-history" type="button" disabled={historyInserted}
                    onClick={() => setHistoryInserted(true)} style={buttonStyle}>
                    {historyInserted ? '已加入历史与第 4 个子代理' : '加入较早 Skill＋第 4 个子代理'}
                </button>
            </header>
            <main data-testid="fixture-main-scroll" aria-label="主对话滚动区" tabIndex={0}
                style={{ minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '12px 0',
                    border: `1px solid ${theme.colors.divider}`, borderRadius: 12, background: theme.colors.surface }}>
                <ChatParagraph id="fixture-chat-before">用户：请检查回复转发流程，并核对中文展示和回归测试。</ChatParagraph>
                <ChatParagraph id="fixture-chat-before-assistant">助手：我会先读取相关技能，随后核对实现与现有测试。下方为合成的技能和子代理摘要，命令未实际执行。</ChatParagraph>
                <section data-testid="fixture-activity-region" aria-label="技能与子代理摘要">
                    <ConversationActivityStrip messages={messages} />
                </section>
                <ChatParagraph id="fixture-chat-after">助手：摘要之后继续显示普通对话。Skills 与子代理名单应自然铺开；鼠标位于摘要区域时，滚轮仍移动这一个主对话滚动区。</ChatParagraph>
                <ChatParagraph id="fixture-chat-after-continuation">用户：我通常只看这些摘要，必要时才打开子代理入口。加入较早记录后，已收起的子代理分组也应继续保持收起。</ChatParagraph>
                <ChatParagraph id="fixture-chat-end">主对话末尾 · 可滚动到这里验证完整可达。</ChatParagraph>
            </main>
            <InspectorSelectionProbe />
        </div>
    </SubagentInspectorProvider>;
}

document.body.style.background = theme.colors.groupped.background;
document.documentElement.dataset.fixtureTheme = 'ginghamDark';
createRoot(document.getElementById('root')!).render(<App />);
